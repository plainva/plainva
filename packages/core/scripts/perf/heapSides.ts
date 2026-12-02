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

/** The ladder's resolution around the edge, in MB. */
export const STEP_MB = 8;

/** The least heap a side's reader reads `file` under, on the ladder: 0 where not even `most` MB does. */
export function leastHeap(sides: Sides, side: Side, file: string, shell: string, reader: string, most: number): number {
  let low = 0;
  let high = 16;
  while (high <= most && !runSide(sides, side, file, high, shell, reader).ok) {
    low = high;
    high *= 2;
  }
  if (high > most) {
    if (low >= most || !runSide(sides, side, file, most, shell, reader).ok) return 0;
    high = most;
  }
  // Between a heap it failed under (`low`) and one it passed under (`high`), down to the ladder's step.
  while (high - low > STEP_MB) {
    const mid = Math.ceil((low + high) / 2 / STEP_MB) * STEP_MB;
    if (mid >= high || mid <= low) break;
    if (runSide(sides, side, file, mid, shell, reader).ok) high = mid;
    else low = mid;
  }
  return high;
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
  /** The app needs no more than `main`: its median least heap is no higher on the ladder. */
  noMore: boolean;
}

/** Each side's least heap `reps` times, in turns, and whether the app needs no more than `main`. */
export function compareSides(sides: Sides, file: string, shell: string, reader: string, most: number, reps = 3): Comparison {
  const app: number[] = [];
  const main: number[] = [];
  for (let k = 0; k < reps; k++) {
    for (const side of (k % 2 === 0 ? ["main", "app"] : ["app", "main"]) as Side[]) (side === "app" ? app : main).push(leastHeap(sides, side, file, shell, reader, most));
  }
  const appMedian = median(app);
  const mainMedian = median(main);
  // A side that reads the note under no heap up to `most` counts as needing more than any that does.
  const need = (x: number) => (x === 0 ? Number.POSITIVE_INFINITY : x);
  return { app, main, appMedian, mainMedian, noMore: need(appMedian) <= need(mainMedian) };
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
