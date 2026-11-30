/**
 * The search for a note whose windows the block stage reads otherwise than
 * the note read whole (`blockStage.ts`), with a new seed each run of the
 * performance workflow, as the edge search draws its notes. A note it finds
 * stands in the run's summary (`GITHUB_STEP_SUMMARY`) with its seed and its
 * number, and the run is red.
 *
 *   tsx scripts/perf/block-stage-search.ts [--seed N] [--notes N] [--minutes N]
 */
import { appendFileSync } from "node:fs";
import { mixedNote, NOTE, READER, rng, windowsAgainstWhole } from "./blockStageNotes.ts";

const arg = (name: string, fallback: number): number => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? Number(process.argv[at + 1]) : fallback;
};
const seed = arg("seed", Math.floor(Math.random() * 1_000_000));
const notes = arg("notes", 100_000);
const until = Date.now() + arg("minutes", 10) * 60_000;
const WINDOWS = [2, 3, 5, 8, 13];

let read = 0;
const found: string[] = [];
const r = rng(seed);
for (let k = 0; k < notes && Date.now() < until && found.length < 5; k++) {
  const text = mixedNote(r);
  const reading = r() < 0.25 ? READER : NOTE;
  const lines = WINDOWS[Math.floor(r() * WINDOWS.length)];
  const difference = windowsAgainstWhole(text, reading, { lines, cost: Number.POSITIVE_INFINITY });
  read++;
  if (difference) found.push(`block stage, seed ${seed}, note ${k}, windows of ${lines} lines, ${reading.properties ? "note" : "reader"}: ${difference}`);
}
console.log(`block stage search: seed ${seed}, ${read} notes, ${found.length} found`);
for (const line of found) {
  console.log(line);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `- ${line}\n`);
}
process.exit(found.length > 0 ? 1 : 0);
