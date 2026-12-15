/**
 * The noise of the note budget's comparison with `main` at a form's threshold
 * (`note-budget.ts --check`, "no more than main"), measured where the check
 * runs. A diagnosis of the check, not a check: it never fails; every value is
 * printed as a JSON line and as a table in the run's summary
 * (`GITHUB_STEP_SUMMARY`): raw numbers, not passed or failed.
 *
 *   tsx scripts/perf/least-heap-ab.ts --form angles [--parses index,tree] [--reps 10] [--step 2] [--lo 24] [--hi 256]
 *   tsx scripts/perf/least-heap-ab.ts --form angles --beside [--parses tree] [--reps 10]
 *   tsx scripts/perf/least-heap-ab.ts --form html --stages [--heap 128] [--live] [--parses index,tree] [--reps 10]
 *
 * Without a mode: the least heap each reader needs, found in steps of `--step`
 * MB, for `main`'s reading (the note's budget off) twice — A/A, `main` against
 * `main` — and the app's (A/B), each `--reps` times, the three sides in turns
 * in one process, their order rotated each round.
 *
 * `--beside`: the check's own step (`noMoreThanMain`, the phone's shell: main's
 * least heap on the check's ladder, then the app's reader under it, at most
 * five runs) and the least heap of main and of the app in steps of `--step`
 * MB, in turns in one process, `--reps` times.
 *
 * `--stages`: main's reader and the app's under `--heap` MB with `--trace-gc`,
 * the reading in its stages (`PLAINVA_HEAP_STAGES`, `stagedChild` in
 * `note-budget.ts`): per stage the heap at its end, the most V8 held before a
 * collection within it (young generation included) and the most alive behind
 * a full collection; `--live` collects the garbage at each stage's end for
 * what stays alive. A reader that runs out of memory leaves its last
 * collections (the log at the cap).
 *
 * `--sides`: `main`'s core against the app's, each bundled without tsx
 * (`heapSides.ts`, `PLAINVA_MAIN_CORE`): with `--at 88,96,104` how many of
 * `--runs` runs of each side pass under each heap, in turns; without it each
 * side's least heap on the check's ladder of 8 MB, `--reps` times.
 *
 * Without `--sides`, "main" above is the branch with the note's budget off —
 * `main` reads no note with a budget, but its core is not this one.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { noMoreThanMain, noteOf, readAsItIs, useShell } from "./note-budget.ts";
import { bundleSides, compareSides, noteFile, passesAt, STEP_MB } from "./heapSides.ts";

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
const summary = process.env.GITHUB_STEP_SUMMARY;
const toSummary = (text: string) => {
  if (summary) appendFileSync(summary, text);
};

/** One reader on the note of `n` units under `heap` MB, in a process of its own (`note-budget.ts --child`). */
function run(n: number, parse: string, bounded: boolean, heap: number, flags: string[] = [], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [`--max-old-space-size=${heap}`, ...flags, "--import", "tsx", HERE, "--child", form, String(n), "1", parse, bounded ? "bounded" : "unbounded"], {
    cwd: CORE,
    encoding: "utf8",
    timeout: 300_000,
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, PLAINVA_NOTE_BUDGET_FACTOR: "1", ...env },
  });
}

/** Whether the reader reads the note of `n` units under `heap` MB. */
function reads(n: number, parse: string, bounded: boolean, heap: number): boolean {
  const done = run(n, parse, bounded, heap);
  return done.status === 0 && /^ok \d+/m.test(done.stdout ?? "");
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

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : NaN;
};

/** A/A and A/B: the least heap of main twice and of the app, in turns. */
function abRounds(n: number): void {
  const SIDES = [
    { side: "main A", bounded: false },
    { side: "main B", bounded: false },
    { side: "app", bounded: true },
  ] as const;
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
    toSummary(`${parse === parses[0] ? "| form | units | reader | main A (MB) | main B (MB) | app (MB) |\n|---|---:|---|---|---|---|\n" : ""}${line}\n`);
  }
}

/** The check's own step beside the least heaps in steps of `step` MB, in turns. */
function besideRounds(n: number): void {
  toSummary("| form | units | reader | round | check: main's least (ladder) | check: the app's runs | main (2 MB steps) | app (2 MB steps) |\n|---|---:|---|---:|---:|---|---:|---:|\n");
  for (const parse of parses) {
    for (let rep = 0; rep < reps; rep++) {
      const row: { check?: ReturnType<typeof noMoreThanMain>; main?: number | null; app?: number | null } = {};
      const turns = [() => (row.check = noMoreThanMain(form, n, parse)), () => (row.main = leastHeap(n, parse, false)), () => (row.app = leastHeap(n, parse, true))];
      for (let k = 0; k < turns.length; k++) turns[(rep + k) % turns.length]();
      console.log(JSON.stringify({ form, n, parse, rep, ...row }));
      toSummary(`| ${form} | ${n} | ${parse} | ${rep} | ${row.check!.least} | ${row.check!.tries.join(", ")} | ${row.main} | ${row.app} |\n`);
    }
  }
}

/** One stage of a staged reading: the heap at its end, what stayed alive, and the most held before a collection within it. */
interface Stage {
  stage: string;
  ms: number;
  used: number;
  live: number | null;
  peak: number;
  /** The most alive behind a full collection (Mark-Compact) within the stage, 0 where none ran. */
  full: number;
}

/** A staged reading under `--trace-gc`: its stages, and the last collections where it did not finish. */
function staged(n: number, parse: string, bounded: boolean, heap: number, live: boolean): { ok: boolean; stages: Stage[]; last: string[] } {
  const done = run(n, parse, bounded, heap, ["--trace-gc", ...(live ? ["--expose-gc"] : [])], { PLAINVA_HEAP_STAGES: live ? "live" : "1" });
  const stages: Stage[] = [];
  const gcs: string[] = [];
  let peak = 0;
  let full = 0;
  for (const line of (done.stdout ?? "").split("\n")) {
    // `[pid:0x…]   1234 ms: Mark-Compact 90.1 (95.3) -> 80.2 (96.1) MB, …`: the heap before the collection.
    const gc = /ms: (?:Scavenge|Mark-Compact|Mark-sweep|Minor Mark-Sweep)[^\d]*([\d.]+) \(([\d.]+)\) -> ([\d.]+)/.exec(line);
    if (gc) {
      peak = Math.max(peak, Number(gc[1]));
      if (/Mark-Compact/.test(line)) full = Math.max(full, Number(gc[3]));
      gcs.push(line.replace(/^\[[^\]]*\]\s*/, "").slice(0, 160));
      continue;
    }
    const mark = /^stage (\S+) (\d+) ([\d.]+) (\S+)/.exec(line);
    if (mark) {
      stages.push({ stage: mark[1], ms: Number(mark[2]), used: Number(mark[3]), live: mark[4] === "-" ? null : Number(mark[4]), peak: Math.max(peak, Number(mark[3])), full });
      peak = 0;
      full = 0;
    }
  }
  const ok = done.status === 0 && /^ok \d+/m.test(done.stdout ?? "");
  return { ok, stages, last: ok ? [] : gcs.slice(-12) };
}

function stageRounds(n: number): void {
  const heap = Number(arg("heap", "128"));
  const live = process.argv.includes("--live");
  for (const parse of parses) {
    const bySide: Record<string, Stage[][]> = { main: [], app: [] };
    const failed: Record<string, number> = { main: 0, app: 0 };
    for (let rep = 0; rep < reps; rep++) {
      for (let k = 0; k < 2; k++) {
        const side = (rep + k) % 2 === 0 ? "main" : "app";
        const result = staged(n, parse, side === "app", heap, live);
        console.log(JSON.stringify({ form, n, parse, heap, live, rep, side, ...result }));
        if (result.ok) bySide[side].push(result.stages);
        else {
          failed[side]++;
          toSummary(`\n${form} ${parse} ${side} under ${heap} MB, round ${rep}: did not finish; its last collections:\n\n\`\`\`\n${result.last.join("\n")}\n\`\`\`\n`);
        }
      }
    }
    const names = bySide.app[0]?.map((stage) => stage.stage) ?? bySide.main[0]?.map((stage) => stage.stage) ?? [];
    let table = `\n${form} (${n} units), ${parse}, ${heap} MB${live ? ", garbage collected at each stage's end" : ""}; did not finish: main ${failed.main}, app ${failed.app} of ${reps}. Medians in MB:\n\n| stage | main: peak | main: most alive | main: at end | main: alive | app: peak | app: most alive | app: at end | app: alive |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n`;
    for (const name of names) {
      const of = (side: string, key: "peak" | "full" | "used" | "live") => {
        const values = bySide[side].map((stages) => stages.find((stage) => stage.stage === name)?.[key]).filter((value): value is number => typeof value === "number");
        return values.length ? median(values).toFixed(1) : "-";
      };
      table += `| ${name} | ${of("main", "peak")} | ${of("main", "full")} | ${of("main", "used")} | ${of("main", "live")} | ${of("app", "peak")} | ${of("app", "full")} | ${of("app", "used")} | ${of("app", "live")} |\n`;
    }
    console.log(table);
    toSummary(table);
  }
}

useShell(["--shell", "phone"]);
const n = readAsItIs(form);
/** `main`'s core against the app's, bundled (`heapSides.ts`): passes under given heaps, or the least heaps. */
function sidesRounds(n: number): void {
  const core = process.env.PLAINVA_MAIN_CORE;
  if (!core) throw new Error("--sides needs PLAINVA_MAIN_CORE, a packages/core/src of main");
  const sides = bundleSides(core);
  const file = noteFile(sides, `${form}-${n}`, noteOf(form, n));
  const at = arg("at", "");
  for (const parse of parses) {
    if (at) {
      const rows = passesAt(sides, file, "phone", parse, at.split(",").map(Number), Number(arg("runs", "20")));
      for (const row of rows) console.log(JSON.stringify({ form, n, parse, ...row, runs: Number(arg("runs", "20")) }));
      toSummary(`\n${form} (${n} units), ${parse}: runs passed of ${arg("runs", "20")} each\n\n| heap | app | main |\n|---:|---:|---:|\n${rows.map((row) => `| ${row.heap} | ${row.app} | ${row.main} |`).join("\n")}\n`);
    } else {
      const result = compareSides(sides, file, "phone", parse, Number(arg("hi", "256")), STEP_MB, 0, Array.from({ length: reps }, (_, k) => k + 1));
      console.log(JSON.stringify({ form, n, parse, ...result }));
      toSummary(`\n${form} (${n} units), ${parse}: least heap app ${result.app.join(" ")} (median ${result.appMedian}), main ${result.main.join(" ")} (median ${result.mainMedian})\n`);
    }
  }
}

if (process.argv.includes("--sides")) sidesRounds(n);
else if (process.argv.includes("--beside")) besideRounds(n);
else if (process.argv.includes("--stages")) stageRounds(n);
else abRounds(n);
