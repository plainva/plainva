/**
 * The app's readers against `main`'s, each bundled without tsx (`heapChild.ts`),
 * read in turns under the same heaps the same number of times: what the note
 * budget's check calls "no more than main", and the diagnosis beside it.
 *
 * `main`'s core is a checkout of `main`'s `packages/core/src` (the workflow
 * extracts it beside the branch, `PLAINVA_MAIN_CORE`). Both bundles take the
 * libraries from the branch's installation; the sides differ in the core.
 *
 * The least heap is searched on a ladder of 8 MB around the edge: doubling up
 * from 16 MB to the first heap a run passes under, then halving the step down
 * to 8 MB. Close to its heap's end V8 varies from run to run, so the sides are
 * read in turns, each as often as the other, and compared by their median.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, "../..");

export type Side = "app" | "main";
export interface Sides {
  bundles: Record<Side, string>;
  dir: string;
}

/** esbuild, as tsx brings it: the core declares no bundler of its own. */
function esbuild(): { buildSync: (options: Record<string, unknown>) => unknown } {
  const fromCore = createRequire(path.join(CORE, "package.json"));
  return createRequire(fromCore.resolve("tsx/package.json"))("esbuild");
}

/** The two bundles of `heapChild.ts`: the branch's core and `main`'s (`mainCore`, a `packages/core/src` of `main`). */
export function bundleSides(mainCore: string): Sides {
  const dir = mkdtempSync(path.join(tmpdir(), "heap-sides-"));
  const bundles = { app: path.join(dir, "app.mjs"), main: path.join(dir, "main.mjs") };
  for (const [side, core] of [["app", path.join(CORE, "src")], ["main", mainCore]] as const) {
    esbuild().buildSync({
      entryPoints: [path.join(HERE, "heapChild.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      outfile: bundles[side],
      alias: { CORE: core },
      nodePaths: [path.join(CORE, "node_modules"), path.resolve(CORE, "../ui/node_modules")],
      logLevel: "warning",
      banner: { js: 'import { createRequire as __heapSidesRequire } from "module"; const require = __heapSidesRequire(import.meta.url);' },
    });
  }
  return { bundles, dir };
}

/** A note to a file the children read. */
export function noteFile(sides: Sides, name: string, text: string): string {
  const file = path.join(sides.dir, `${name.replace(/[^\w.-]/g, "_")}.md`);
  writeFileSync(file, text);
  return file;
}

export interface Run {
  ok: boolean;
  why: string;
  ms: number;
}

/** One side's reader of `file` under `heap` MB, in a process of its own. */
export function runSide(sides: Sides, side: Side, file: string, heap: number, shell: string, reader: string, timeout = 300_000): Run {
  const run = spawnSync(process.execPath, [`--max-old-space-size=${heap}`, sides.bundles[side], file, side, shell, reader], { encoding: "utf8", timeout });
  const out = /^ok (\d+)/m.exec(run.stdout ?? "");
  if (run.status === 0 && out) return { ok: true, why: "", ms: Number(out[1]) };
  const late = run.status === null && (run.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  return { ok: false, ms: 0, why: /heap out of memory|Allocation failed/i.test(run.stderr ?? "") ? "out of memory" : late ? "over its time" : `exit ${run.status}` };
}

/** The ladder's resolution around the edge, in MB: the diagnosis's (`least-heap-ab.ts`). */
export const STEP_MB = 8;
/** The resolution of the check's comparison with `main` (`compareSides`), in MB. */
export const FINE_STEP_MB = 2;

/**
 * What the app's readers may need more than `main`'s at a form's threshold:
 * the note budget's own code — the block stage and the micromark parsers it
 * keeps, compiled on the first scan before the parse — a fixed amount that
 * does not grow with the note (`compareSides` holds that: at half the note
 * the app may need no less more than at the note). Measured 2026-12-06 on the
 * runner (ubuntu-latest, Node 22; 10 runs a heap in steps of 2 MB, perf run
 * 47608682771): callouts' index `main` from 72 MB, the app from 74, its tree
 * 72 and 74 to 76; mailthread 48 and 50; ticks 88 and 90 — notes of 124 to
 * 235 KB alike. On Node 24 the two need the same. Alive after the parse the
 * app holds 0.6 MB more (the stage's code and parsers).
 *
 * It may only go down. Whoever wants it raised lays the numbers before the
 * maintainer (coordination, 2026-12-06, until the maintainer's word).
 */
export const BUDGET_CODE_MB = 2;

/** The least heap on a ladder of `step` MB under which `passes` holds, searched from 16 MB up: 0 where not even `most` does. */
export function leastOnLadder(passes: (heap: number) => boolean, most: number, step = STEP_MB): number {
  let low = 0;
  let high = 16;
  while (high <= most && !passes(high)) {
    low = high;
    high *= 2;
  }
  if (high > most) {
    if (low >= most || !passes(most)) return 0;
    high = most;
  }
  // Between a heap it failed under (`low`) and one it passed under (`high`), down to the ladder's step.
  while (high - low > step) {
    const mid = Math.ceil((low + high) / 2 / step) * step;
    if (mid >= high || mid <= low) break;
    if (passes(mid)) high = mid;
    else low = mid;
  }
  return high;
}

/**
 * The least heap on a ladder of `step` MB, searched from `near` (a least heap
 * found before for the same note): down while it passes, up until it does.
 * The same answer as `leastOnLadder` where the edge is sharp; two or three
 * runs where the sides lie close, as at a threshold.
 */
export function leastNear(passes: (heap: number) => boolean, most: number, near: number, step = FINE_STEP_MB): number {
  if (near <= 0) return leastOnLadder(passes, most, step);
  let heap = Math.min(most, Math.ceil(near / step) * step);
  if (passes(heap)) {
    while (heap - step >= step && passes(heap - step)) heap -= step;
    return heap;
  }
  while (heap + step <= most) {
    heap += step;
    if (passes(heap)) return heap;
  }
  return 0;
}

/** The least heap a side's reader reads `file` under, on a ladder of `step` MB: 0 where not even `most` MB does. */
export function leastHeap(sides: Sides, side: Side, file: string, shell: string, reader: string, most: number, step = STEP_MB): number {
  return leastOnLadder((heap) => runSide(sides, side, file, heap, shell, reader).ok, most, step);
}

const median = (xs: number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};

export interface Comparison {
  app: number[];
  main: number[];
  appMedian: number;
  mainMedian: number;
  /** The app's median least heap less `main`'s, in MB; infinite where only `main` reads the note under `most`. */
  more: number;
  /** The app needs no more than `main` and `allowance` (`BUDGET_CODE_MB`): its median least heap no higher. */
  noMore: boolean;
}

/** Each side's least heaps compared by their medians: a side that reads the note under no heap (0) needs more than any. */
export function judgedSides(app: number[], main: number[], allowance = 0): Comparison {
  const appMedian = median(app);
  const mainMedian = median(main);
  const need = (x: number) => (x === 0 ? Number.POSITIVE_INFINITY : x);
  const more = need(appMedian) - need(mainMedian);
  return { app, main, appMedian, mainMedian, more: Number.isNaN(more) ? 0 : more, noMore: need(appMedian) <= need(mainMedian) + allowance };
}

/** Whether what the app needs more than `main` grows with the note: more at the note than at half of it (never less than none). */
export function growsWithNote(atNote: Pick<Comparison, "more">, atHalf: Pick<Comparison, "more">): boolean {
  return atNote.more > Math.max(0, atHalf.more);
}

/**
 * Each side's least heap `reps` times, in turns, on a ladder of `step` MB, and
 * whether the app needs no more than `main` and `allowance` MB. `main`'s first
 * is searched from the bottom, every other from it (`leastNear`).
 */
export function compareSides(sides: Sides, file: string, shell: string, reader: string, most: number, reps = 3, step = STEP_MB, allowance = 0): Comparison {
  const app: number[] = [];
  const main: number[] = [];
  let first = 0;
  for (let k = 0; k < reps; k++) {
    for (const side of (k % 2 === 0 ? ["main", "app"] : ["app", "main"]) as Side[]) {
      const passes = (heap: number) => runSide(sides, side, file, heap, shell, reader).ok;
      const least = first > 0 ? leastNear(passes, most, first, step) : leastOnLadder(passes, most, step);
      if (first === 0 && side === "main") first = least;
      (side === "app" ? app : main).push(least);
    }
  }
  return judgedSides(app, main, allowance);
}

/** How many of `runs` runs of each side pass under each heap, in turns. */
export function passesAt(sides: Sides, file: string, shell: string, reader: string, heaps: readonly number[], runs: number): Array<{ heap: number; app: number; main: number }> {
  return heaps.map((heap) => {
    const passed = { app: 0, main: 0 };
    for (let k = 0; k < runs; k++) {
      for (const side of (k % 2 === 0 ? ["main", "app"] : ["app", "main"]) as Side[]) if (runSide(sides, side, file, heap, shell, reader).ok) passed[side]++;
    }
    return { heap, ...passed };
  });
}
