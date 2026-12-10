/**
 * The gate before a report: notes `--from` to `--to` of `--seed` (`noteJudge.ts`),
 * each judged at two levels against the note read whole —
 *
 *  - the block stage alone, in windows of 2 to 21 lines (by the note's number)
 *    and in the product's: leaves, the facts of every line and where it reads
 *    to, both ways; an end before the note's end, the bound of work and a throw
 *    are findings;
 *  - every reader under four budgets (`JUDGED_BUDGETS`): what is not reported
 *    as a part not read is read as the note read whole reads it.
 *
 * One line per finding (the first few of each kind), and a last line with the
 * counts. The exit code is 1 where a finding was made.
 *
 *     tsx scripts/perf/noteJudgeRun.ts --seed 51 --from 0 --to 4000 [--seconds 170] [--no-reader] [--stage-only]
 */
import { lineStartsOf, readNoteBlocks, type BlockStageStats } from "../../src/blockStage.ts";
import { judgeNote, noteOf } from "./noteJudge.ts";

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : fallback;
};
const seed = Number(arg("seed", "51"));
const from = Number(arg("from", "0"));
const to = Number(arg("to", "100"));
const until = Date.now() + Number(arg("seconds", "1000000000")) * 1000;
const withReader = !process.argv.includes("--no-reader");
// The block stage alone, no reader: the quick half of the gate.
const stageOnly = process.argv.includes("--stage-only");
const NOTE = { tables: true, properties: true };
const READER = { tables: true, properties: false };
const WINDOWS = [2, 3, 4, 5, 8, 13, 21];

const counts: Record<string, number> = {};
let notes = 0;
let last = from - 1;
let mostWork = 0;
const report = (k: number, kind: string, text: string) => {
  counts[kind] = (counts[kind] ?? 0) + 1;
  if (counts[kind] <= 3) console.log(`seed=${seed} note=${k} ${kind}: ${text.slice(0, 400)}`);
};
const shape = (read: ReturnType<typeof readNoteBlocks>) => ({
  leaves: Array.from({ length: read.count }, (_, i) => Array.from(read.leaves.subarray(3 * i, 3 * i + 3)).join(":")),
  facts: read.lineFacts,
  readTo: read.readTo,
});

for (let k = from; k < to && Date.now() < until; k++) {
  const text = noteOf(seed, k);
  notes++;
  last = k;
  const starts = lineStartsOf(text);
  for (const [reading, lines] of [[k % 3 === 0 ? READER : NOTE, WINDOWS[k % WINDOWS.length]], [NOTE, 0]] as const) {
    const stats: BlockStageStats = { windows: 0, replays: 0, regrows: 0, rejected: 0, passes: 0, lines: 0, exhausted: 0 };
    const whole = shape(readNoteBlocks(text, starts, reading, { lines: starts.length + 1, cost: Number.POSITIVE_INFINITY }));
    let windows: ReturnType<typeof shape>;
    try {
      windows = shape(readNoteBlocks(text, starts, reading, lines ? { lines, cost: Number.POSITIVE_INFINITY, stats } : { stats }));
    } catch (error) {
      report(k, "STAGE-THROW", String((error as Error).message));
      continue;
    }
    const where = lines ? `windows of ${lines}` : "the product's windows";
    mostWork = Math.max(mostWork, stats.lines / (starts.length + (lines || 1_000)));
    if (stats.exhausted) report(k, "STAGE-EXHAUSTED", `${where}: ${stats.lines} lines read of ${starts.length}`);
    if (windows.readTo < text.length) report(k, "STAGE-ENDS", `${where}: read to ${windows.readTo} of ${text.length}`);
    const known = new Set(whole.leaves);
    const own = new Set(windows.leaves);
    const missing = whole.leaves.filter((leaf) => Number(leaf.split(":")[1]) < windows.readTo && !own.has(leaf));
    const extra = windows.leaves.filter((leaf) => !known.has(leaf));
    if (missing.length || extra.length) report(k, "STAGE-LEAVES", `${where}: only whole ${missing.slice(0, 2).join(" ")}, only in windows ${extra.slice(0, 2).join(" ")}`);
    else {
      for (let line = 0; line + 1 < starts.length && starts[line] < windows.readTo; line++) {
        if (whole.facts[line] !== windows.facts[line]) {
          report(k, "STAGE-FACTS", `${where}: line ${line} whole ${whole.facts[line]}, windows ${windows.facts[line]}`);
          break;
        }
      }
    }
  }
  if (!stageOnly) for (const finding of judgeNote(text, undefined, withReader)) report(k, finding.split(" ").slice(0, 2).join(" "), finding);
}
const found = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(`DONE seed=${seed} notes ${from}..${last} (${notes}) findings=${found} most work=${mostWork.toFixed(2)} lines a line ${JSON.stringify(counts)}`);
process.exit(found ? 1 : 0);
