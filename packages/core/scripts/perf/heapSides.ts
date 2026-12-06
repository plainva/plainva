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
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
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
  /** What a side's process is given besides (`probeSides`: the stand-in of a need that grows with the note). */
  env?: Partial<Record<Side, Record<string, string>>>;
  /** The `packages/core/src` of `main` the side `main` is bundled from. */
  mainCore?: string;
}

/**
 * V8 measured without the noise of its threads (`--predictable`: one thread,
 * collections at fixed points), under a seed: a run under a heap then passes
 * or not, the same in every run. Close to the end of its heap V8 otherwise
 * passes a reader in some runs and not in others, and not monotonically: at
 * 58 MB 9 of 10, at 60 MB 4 of 10 (runner, Node 22, images, 2026-12-06). One
 * seed still moves with what does not matter — the paths in a bundle moved a
 * reader's least heap a step —, so each side is measured under `SEEDS` and
 * compared by the median (callouts' index, eight seeds: `main` 70 MB seven
 * times, 68 once; the app 72 six times, 70 twice). The same engine: the flags
 * change how it collects, not what it reads.
 */
export const SEEDS = [1, 2, 3, 4, 5];
/**
 * And with a young generation of a fixed size: V8 sizes it by the heap's
 * limit, so that a reader passed under 72 MB, failed under 112 and 128 MB and
 * passed under 160 (main's index, callouts, `--predictable`, 2026-12-06) — the
 * ladder, which doubles up to the shell's heap, took the failure there for
 * "never". With semi-spaces of 16 MB each (Node's on 64 bits) a reader passes
 * from one heap on, under every larger one.
 */
export const SEMI_SPACE_MB = 16;
export function measureFlags(seed: number): string[] {
  return ["--predictable", `--min-semi-space-size=${SEMI_SPACE_MB}`, `--max-semi-space-size=${SEMI_SPACE_MB}`, `--random-seed=${seed}`, `--hash-seed=${seed}`];
}

/**
 * The two probes of the check (`note-budget.ts --check --probe`), each in the
 * place of the app's side: `self`, `main`'s readers against themselves (the
 * check must find no more need); `plant`, `main`'s readers holding beside the
 * note `PLANT_BYTES_PER_CHAR` bytes for each of its characters — some 4 MB at
 * callouts' threshold, half that at half the note — through the reading (the
 * check must find it, at the note over the budget's code and growing).
 */
export type Probe = "self" | "plant";
export const PLANT_BYTES_PER_CHAR = 30;
export function probeSides(sides: Sides, probe: Probe): Sides {
  return {
    ...sides,
    bundles: { app: probe === "self" ? (selfBundles.get(sides) ?? selfBundle(sides)) : sides.bundles.main, main: sides.bundles.main },
    env: probe === "plant" ? { app: { HEAP_PLANT_PER_CHAR: String(PLANT_BYTES_PER_CHAR) } } : {},
  };
}
const selfBundles = new Map<Sides, string>();
function selfBundle(sides: Sides): string {
  const bundle = bundleSelf(sides);
  selfBundles.set(sides, bundle);
  return bundle;
}

/** esbuild, as tsx brings it: the core declares no bundler of its own. */
function esbuild(): { buildSync: (options: Record<string, unknown>) => unknown } {
  const fromCore = createRequire(path.join(CORE, "package.json"));
  return createRequire(fromCore.resolve("tsx/package.json"))("esbuild");
}

/** The two bundles of `heapChild.ts`: the branch's core and `main`'s (`mainCore`, a `packages/core/src` of `main`). */
function bundleCore(core: string, outfile: string): void {
  esbuild().buildSync({
    entryPoints: [path.join(HERE, "heapChild.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    alias: { CORE: core },
    nodePaths: [path.join(CORE, "node_modules"), path.resolve(CORE, "../ui/node_modules")],
    logLevel: "warning",
    banner: { js: 'import { createRequire as __heapSidesRequire } from "module"; const require = __heapSidesRequire(import.meta.url);' },
  });
}

export function bundleSides(mainCore: string): Sides {
  const dir = mkdtempSync(path.join(tmpdir(), "heap-sides-"));
  const bundles = { app: path.join(dir, "app.mjs"), main: path.join(dir, "main.mjs") };
  bundleCore(path.join(CORE, "src"), bundles.app);
  bundleCore(mainCore, bundles.main);
  return { bundles, dir, mainCore };
}

/**
 * `main`'s core bundled once more from a copy of it in another folder: the
 * same code, its bundle different only in its paths — the perturbation that
 * moved a reader's least heap a step under one seed (the app's from two
 * worktrees: 72 and 70 MB, callouts, 2026-12-06). The probe `self` compares
 * `main` with it: what the check finds there is its noise.
 */
function bundleSelf(sides: Sides): string {
  const copy = path.join(sides.dir, "main-copy", "src");
  cpSync(sides.mainCore!, copy, { recursive: true });
  const outfile = path.join(sides.dir, "self.mjs");
  bundleCore(copy, outfile);
  return outfile;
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
export function runSide(sides: Sides, side: Side, file: string, heap: number, shell: string, reader: string, timeout = 300_000, seed = SEEDS[0]): Run {
  const run = spawnSync(process.execPath, [`--max-old-space-size=${heap}`, ...measureFlags(seed), sides.bundles[side], file, side, shell, reader], { encoding: "utf8", timeout, env: { ...process.env, ...(sides.env?.[side] ?? {}) } });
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
 * Each side's least heap under each of `SEEDS`, on a ladder of `step` MB, and
 * whether the app needs no more than `main` and `allowance` MB, by the median.
 * `main`'s least heap under the first seed is searched from the bottom, every
 * other from it (`leastNear`): under the seeds they lie a step or two apart.
 */
export function compareSides(sides: Sides, file: string, shell: string, reader: string, most: number, step = STEP_MB, allowance = 0, seeds: readonly number[] = SEEDS): Comparison {
  const app: number[] = [];
  const main: number[] = [];
  let first = 0;
  for (const seed of seeds) {
    for (const side of ["main", "app"] as Side[]) {
      const passes = (heap: number) => runSide(sides, side, file, heap, shell, reader, 300_000, seed).ok;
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
