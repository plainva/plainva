/**
 * The noise of the note budget's comparison with `main` at a form's threshold
 * (`note-budget.ts --check`, "no more than main"), measured where the check
 * runs: the least heap each reader needs, found in steps of `--step` MB, for
 * `main`'s reading (the note's budget off) twice — A/A, `main` against `main`
 * — and the app's (A/B), each `--reps` times, the three sides in turns in one
 * process, their order rotated each round. Every value is printed as a JSON
 * line and as a table in the run's summary (`GITHUB_STEP_SUMMARY`): raw
 * numbers, not passed or failed.
 *
 *   tsx scripts/perf/least-heap-ab.ts --form angles [--parses index,tree] [--reps 10] [--step 2] [--lo 24] [--hi 256]
 *
 * A diagnosis of the check, not a check: it never fails.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readAsItIs } from "./note-budget.ts";

const HERE = fileURLToPath(new URL("./note-budget.ts", import.meta.url));
const CORE = fileURLToPath(new URL("../..", import.meta.url));
const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : fallback;
};
const form = arg("form", "angles");
const parses = arg("parses", "index,tree").split(",");
const reps = Number(arg("reps", "10"));
const step = Number(arg("step", "2"));
const lowest = Number(arg("lo", "24"));
const highest = Number(arg("hi", "256"));

/** Whether the reader reads the note of `n` units under `heap` MB, in a process of its own (`note-budget.ts --child`). */
function reads(n: number, parse: string, bounded: boolean, heap: number): boolean {
  const run = spawnSync(process.execPath, [`--max-old-space-size=${heap}`, "--import", "tsx", HERE, "--child", form, String(n), "1", parse, bounded ? "bounded" : "unbounded"], { cwd: CORE, encoding: "utf8", timeout: 300_000, env: { ...process.env, PLAINVA_NOTE_BUDGET_FACTOR: "1" } });
  return run.status === 0 && /^ok \d+/m.test(run.stdout ?? "");
}

/** The least heap in steps of `step` MB under which the reader reads the note, or null over `highest`. */
function leastHeap(n: number, parse: string, bounded: boolean): number | null {
  if (!reads(n, parse, bounded, highest)) return null;
  let lo = lowest;
  let hi = highest;
  while (hi - lo > step) {
    const mid = lo + Math.floor((hi - lo) / 2 / step) * step;
    if (reads(n, parse, bounded, mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

const n = readAsItIs(form);
const SIDES = [
  { side: "main A", bounded: false },
  { side: "main B", bounded: false },
  { side: "app", bounded: true },
] as const;
const summary = process.env.GITHUB_STEP_SUMMARY;
for (const parse of parses) {
  const values: Record<string, Array<number | null>> = { "main A": [], "main B": [], app: [] };
  for (let rep = 0; rep < reps; rep++) {
    for (let k = 0; k < SIDES.length; k++) {
      const { side, bounded } = SIDES[(rep + k) % SIDES.length];
      const least = leastHeap(n, parse, bounded);
      values[side].push(least);
      console.log(JSON.stringify({ form, n, parse, rep, side, least }));
    }
  }
  const line = `| ${form} | ${n} | ${parse} | ${values["main A"].join(" ")} | ${values["main B"].join(" ")} | ${values.app.join(" ")} |`;
  console.log(line);
  if (summary) appendFileSync(summary, `${parse === parses[0] ? "| form | units | reader | main A (MB) | main B (MB) | app (MB) |\n|---|---:|---|---|---|---|\n" : ""}${line}\n`);
}
