/**
 * The app's readers against `main`'s, each bundled without tsx (`heapChild.ts`),
 * read in turns under the same heaps the same number of times: what the note
 * budget's check calls "no more than main", and the diagnosis beside it.
 *
 * `main`'s core is a checkout of `main`'s `packages/core/src` (the workflow
 * extracts it beside the branch, `PLAINVA_MAIN_CORE`). With `PLAINVA_MAIN_OWN_DEPS=1` its side takes the libraries
 * from the reference's own installation (`modulesOf`), and the bundles say where each side's libraries came from
 * (`dependencyFault`); without, both take the branch's and the sides differ in the core.
 *
 * The least heap is searched on a ladder of 8 MB around the edge: doubling up
 * from 16 MB to the first heap a run passes under, then halving the step down
 * to 8 MB. Close to its heap's end V8 varies from run to run, so the sides are
 * read in turns, each as often as the other, and compared by their median.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
  /** The libraries the side `main` (and the probe `self`) is bundled with (`modulesOf`). */
  mainModules?: string[];
  /** Whether those are the reference's own installation: then a change of the lockfile or the patches is compared. */
  ownDependencies?: boolean;
  /** Where each side's bundle took its libraries from, as esbuild resolved them (`librariesOf`). */
  libraries?: Record<Side, Libraries>;
}

/** The libraries a bundle took, as esbuild resolved them: each package's folder, and micromark's version and patch. */
export interface Libraries {
  /** The folder of every package the bundle took a file from, resolved (pnpm's store folder, not the link). */
  roots: string[];
  /** micromark as the bundle took it: `micromark@<version>`, with pnpm's patch hash where a patch was applied. */
  micromark: string | null;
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
export const SEEDS = seedsOf(process.env.HEAP_SEEDS);

/**
 * The seeds `1..n`: five, or `HEAP_SEEDS` (by hand, `check_seeds`), a diagnosis of the spread — its first five are the
 * five of every check, so one run shows the median of five beside the median of all. Anything but a whole number from
 * 1 to 15 stops the check, named.
 */
export function seedsOf(given: string | undefined): number[] {
  const n = given === undefined || given === "" ? 5 : Number(given);
  if (!Number.isInteger(n) || n < 1 || n > 15) throw new Error(`HEAP_SEEDS: ${given} is not a number of seeds from 1 to 15`);
  return Array.from({ length: n }, (_, i) => i + 1);
}
/**
 * And with a young generation of a fixed size: V8 sizes it by the heap's
 * limit, so that a reader passed under 72 MB, failed under 112 and 128 MB and
 * passed under 160 (main's index, callouts, `--predictable`, 2026-12-06) — the
 * ladder, which doubles up to the shell's heap, took the failure there for
 * "never". With semi-spaces of 16 MB each (Node's on 64 bits) a reader passes
 * from one heap on, under every larger one.
 */
export const SEMI_SPACE_MB = 16;
/**
 * A few hundred KB held from the child's start, by the seed, the same on both
 * sides: the seeds move what V8 decides, not where a bundle's code and strings
 * put the heap's objects — the same code from another folder needed a step
 * more under all five seeds (emphasis, runner, probe self). The jitter moves
 * that layout from seed to seed (96 to 480 KB).
 */
export function jitterKb(seed: number): number {
  return ((seed * 7919) % 41) * 16;
}
export function measureFlags(seed: number): string[] {
  // `HEAP_V8_FLAGS` (by hand, `check_v8_flags`): V8 flags beside these, for a diagnosis — under `--predictable` Node 22
  // marks incrementally in no steps, and a reading's least heap there follows when its marking begins
  // (`noteBudgetVerdict.ts`).
  const extra = (process.env.HEAP_V8_FLAGS ?? "").split(/\s+/).filter((flag) => /^--[a-z0-9-]+(=[\w.-]+)?$/.test(flag));
  // On Node 22 every reading marks without increments: there the plant held from the start began the marking earlier
  // and lowered the least heap, and an excess of its size could not be seen at prose, escapes, emails and callouts
  // (run 47765027621); without increments it shows 8 to 10 MB, as on Node 24 (run 47778266857). Both sides alike.
  const node22 = process.versions.node.split(".")[0] === "22" && !extra.includes("--no-incremental-marking") ? ["--no-incremental-marking"] : [];
  return ["--predictable", `--min-semi-space-size=${SEMI_SPACE_MB}`, `--max-semi-space-size=${SEMI_SPACE_MB}`, `--random-seed=${seed}`, `--hash-seed=${seed}`, ...node22, ...extra];
}

/**
 * The two probes of the check (`note-budget.ts --check --probe`), each in the
 * place of the app's side: `self`, `main`'s readers against themselves bundled
 * from a copy in another folder — what the comparison finds there is its noise
 * (`NOISE_MB` is set from it); `plant`, `main`'s readers holding beside the
 * note `PLANT_MB` from the start through the reading — the check must find it; `blind`, `main`'s readers holding
 * more than any heap of the ladder (`BLIND_MB`), so that the app's side reads at no step: a reader that does not
 * read at all (out of memory, a dead child, over its time) — the check must turn it red (review of the memory gate,
 * round one, H1).
 */
export type Probe = "self" | "plant" | "blind";
/** What the probe `blind` holds: more than the largest heap any side is measured under. */
export const BLIND_MB = 512;
/** What the probe `plant` holds: the threshold and two steps of the ladder. */
export const PLANT_MB = () => NOISE_MB + 2 * FINE_STEP_MB;
export function probeSides(sides: Sides, probe: Probe): Sides {
  return {
    ...sides,
    bundles: { app: probe === "self" ? (selfBundles.get(sides) ?? selfBundle(sides)) : sides.bundles.main, main: sides.bundles.main },
    env: probe === "plant" ? { app: { HEAP_PLANT_MB: String(PLANT_MB()) } } : probe === "blind" ? { app: { HEAP_PLANT_MB: String(BLIND_MB) } } : {},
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

/** This state's libraries: the core's installation, and the UI's beside it. */
const THIS_STATE_MODULES = [path.join(CORE, "node_modules"), path.resolve(CORE, "../ui/node_modules")];

/**
 * The libraries `main`'s side is bundled with. With `own` (`PLAINVA_MAIN_OWN_DEPS=1`, the performance workflow) the
 * reference's own installation beside its core — `packages/core/node_modules` of the checkout `mainCore` lies in, its
 * lockfile and patches installed —, so that a change of the dependencies is compared like a change of the core; it
 * must be there. Without, this state's, as until 2026-12-15: a comparison that sees the core's part only.
 */
export function modulesOf(mainCore: string, own: boolean): string[] {
  if (!own) return THIS_STATE_MODULES;
  const modules = path.resolve(mainCore, "../node_modules");
  if (!existsSync(modules)) throw new Error(`PLAINVA_MAIN_OWN_DEPS: no ${modules}: the reference has no installation of its own (pnpm install --frozen-lockfile --filter @plainva/core... in its checkout)`);
  const ui = path.resolve(mainCore, "../../ui/node_modules");
  return existsSync(ui) ? [modules, ui] : [modules];
}

/**
 * A bundle of `heapChild.ts` with `core` and `modules`. The app's from where the child lies, beside this state's
 * installation; `main`'s from a copy of it in `dir`, where no installation lies above it, so that its own imports
 * (`unified`, the remark plugins) come from `modules` too, as the core's imports come from the installation beside
 * that core.
 */
function bundleCore(core: string, outfile: string, modules: string[], dir?: string): Libraries {
  let entry = path.join(HERE, "heapChild.ts");
  if (dir) {
    mkdirSync(path.join(dir, "entry"), { recursive: true });
    cpSync(entry, path.join(dir, "entry", "heapChild.ts"));
    entry = path.join(dir, "entry", "heapChild.ts");
  }
  const built = esbuild().buildSync({
    metafile: true,
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    alias: { CORE: core },
    nodePaths: modules,
    logLevel: "warning",
    banner: { js: 'import { createRequire as __heapSidesRequire } from "module"; const require = __heapSidesRequire(import.meta.url);' },
  }) as { metafile: { inputs: Record<string, unknown> } };
  return librariesOf(Object.keys(built.metafile.inputs).map((input) => path.resolve(input)));
}

/**
 * The packages among a bundle's input files (esbuild's metafile, paths resolved as it resolved them: through pnpm's
 * links to the store folder): each package's folder, and micromark's version with the patch pnpm applied, from its
 * folder's name in the store (`micromark@4.0.3_patch_hash=…`).
 */
export function librariesOf(files: readonly string[]): Libraries {
  const roots = new Set<string>();
  for (const file of files) {
    const parts = file.split(/[\\/]/);
    const at = parts.lastIndexOf("node_modules");
    if (at < 0 || at + 1 >= parts.length) continue;
    roots.add(parts.slice(0, at + (parts[at + 1].startsWith("@") ? 3 : 2)).join(path.sep));
  }
  const micromark = [...roots].find((root) => path.basename(root) === "micromark" && !path.dirname(root).endsWith(`${path.sep}@micromark`));
  let mark: string | null = null;
  if (micromark) {
    const manifest = path.join(micromark, "package.json");
    const version = existsSync(manifest) ? ((JSON.parse(readFileSync(manifest, "utf8")) as { version?: string }).version ?? "?") : "?";
    const patch = /patch_hash=([0-9a-z]+)/.exec(micromark)?.[1];
    mark = `micromark@${version}${patch ? ` patch ${patch.slice(0, 12)}` : ""}`;
  }
  return { roots: [...roots].sort(), micromark: mark };
}

/**
 * Why the comparison of the dependencies is none, where the reference's own installation is demanded
 * (`PLAINVA_MAIN_OWN_DEPS=1`): `main`'s side was not bundled with it, took no library at all, or took a library from
 * where the app's side took it — then a change of the lockfile or the patches would be compared with itself (review
 * of the memory gate's fourth part, round one, H2/H3: with its log still saying "with its own dependencies"). Null
 * where it is a comparison, or where none was demanded. A comparison that is none is missing in the verdict, never
 * green.
 */
export function dependencyFault(sides: Sides, demanded = process.env.PLAINVA_MAIN_OWN_DEPS === "1"): string | null {
  if (!demanded) return null;
  if (!sides.ownDependencies) return "the reference's own installation was demanded, main's side was bundled without it";
  const libraries = sides.libraries;
  if (!libraries || libraries.main.roots.length === 0) return "main's side took no library: where its libraries came from is not known";
  if (libraries.app.roots.length === 0) return "the app's side took no library: where its libraries came from is not known";
  const app = new Set(libraries.app.roots);
  const shared = libraries.main.roots.filter((root) => app.has(root));
  if (shared.length) return `main's side took ${shared.length} libraries from where the app's side took them (${shared.slice(0, 3).map((root) => path.basename(root)).join(", ")}${shared.length > 3 ? ", …" : ""}): the dependencies compared with themselves`;
  return null;
}

export function bundleSides(mainCore: string, own = process.env.PLAINVA_MAIN_OWN_DEPS === "1"): Sides {
  const dir = mkdtempSync(path.join(tmpdir(), "heap-sides-"));
  const bundles = { app: path.join(dir, "app.mjs"), main: path.join(dir, "main.mjs") };
  const mainModules = modulesOf(mainCore, own);
  const app = bundleCore(path.join(CORE, "src"), bundles.app, THIS_STATE_MODULES);
  const main = bundleCore(mainCore, bundles.main, mainModules, dir);
  return { bundles, dir, mainCore, mainModules, ownDependencies: own, libraries: { app, main } };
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
  bundleCore(copy, outfile, sides.mainModules ?? THIS_STATE_MODULES, path.join(sides.dir, "main-copy"));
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
  const started = performance.now();
  const run = spawnSync(process.execPath, [`--max-old-space-size=${heap}`, ...measureFlags(seed), sides.bundles[side], file, side, shell, reader], { encoding: "utf8", timeout, env: { ...process.env, HEAP_JITTER_KB: String(jitterKb(seed)), ...(sides.env?.[side] ?? {}) } });
  const out = /^ok (\d+)/m.exec(run.stdout ?? "");
  const late = run.status === null && (run.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  const result: Run = run.status === 0 && out
    ? { ok: true, why: "", ms: Number(out[1]) }
    : { ok: false, ms: 0, why: /heap out of memory|Allocation failed/i.test(run.stderr ?? "") ? "out of memory" : late ? "over its time" : `exit ${run.status}` };
  // `HEAP_TRACE=1`: every child of the ladder, for a diagnosis (which side under which heap failed how, and how long
  // it took): on stderr, beside the check's own lines.
  if (process.env.HEAP_TRACE) {
    // V8's reason (`FATAL ERROR: …`) and its last two collections (`<--- Last few GCs --->`), not the native stack.
    const lines = (run.stderr ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
    const last = [...lines.filter((line) => /mark-compact|scavenge|mark-sweep/i.test(line)).slice(-2), ...lines.filter((line) => /^FATAL ERROR|^# Fatal|out of memory:/i.test(line)).slice(-1)].join(" | ").slice(0, 600);
    console.error(`trace    ${path.basename(file)} ${reader} ${side}${sides.env?.[side]?.HEAP_PLANT_MB ? "+plant" : ""} ${heap} MB seed ${seed}: ${result.ok ? `ok ${result.ms} ms` : `FAIL ${result.why}`} after ${Math.round(performance.now() - started)} ms${last ? `; ${last}` : ""}`);
  }
  return result;
}

/** The ladder's resolution around the edge, in MB: the diagnosis's (`least-heap-ab.ts`). */
export const STEP_MB = 8;
/** The resolution of the check's comparison with `main` (`compareSides`), in MB. */
export const FINE_STEP_MB = 2;

/**
 * What the comparison cannot tell apart, in MB: the largest difference the
 * probe `self` finds between `main` and `main` bundled from another folder,
 * over every form of the phone and five runs on the runner (Node 22), and one
 * step of the ladder. The app needs no more than `main` and this at a form's
 * threshold; a difference under it is not a finding (coordination, 2026-12-06:
 * the check says what it resolves). It is set from the probe's numbers before
 * the branch is measured with it, and raised by no one without numbers.
 *
 * Set 2026-12-06 from five runs of the probe self on the runner (Node 22,
 * branch feature/l14-memory-gate-2 at ead07520b; runs 47664274751,
 * 47664288935, 47664302650, 47664315587, 47664329426; 58 forms, two readers):
 * at the note the copy needed at most 2 MB more than main (callouts' index;
 * code's and rules' tree), otherwise the same; at half the note between 2 MB
 * less and 8 MB more (tablemd), which is printed, not judged. 2 MB and a step.
 */
export const NOISE_MB = 4;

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

/** How many steps `leastNear` walks before it halves: a few runs where the sides lie close. */
const CLOSE_STEPS = 4;

/**
 * The least heap on a ladder of `step` MB, searched from `near` (a least heap
 * found before for the same note): down while it passes, up until it does —
 * `CLOSE_STEPS` steps, then halved. The same answer as `leastOnLadder` where
 * the edge is sharp; two or three runs where the sides lie close, as at a
 * threshold, and a few more where one lies far from the other. Walked a step
 * at a time, the branch's reader of `tablecols20`, 24 MB under `main`'s and
 * half a minute a run under a tight heap, took a group of the check past its
 * two hours (2026-12-07).
 */
export function leastNear(passes: (heap: number) => boolean, most: number, near: number, step = FINE_STEP_MB): number {
  if (near <= 0) return leastOnLadder(passes, most, step);
  const between = (low: number, high: number): number => {
    while (high - low > step) {
      const mid = Math.ceil((low + high) / 2 / step) * step;
      if (mid >= high || mid <= low) break;
      if (passes(mid)) high = mid;
      else low = mid;
    }
    return high;
  };
  let heap = Math.min(most, Math.ceil(near / step) * step);
  if (passes(heap)) {
    for (let down = 0; down < CLOSE_STEPS; down++) {
      if (heap - step < step || !passes(heap - step)) return heap;
      heap -= step;
    }
    return between(0, heap);
  }
  for (let up = 0; up < CLOSE_STEPS; up++) {
    if (heap + step > most) return 0;
    heap += step;
    if (passes(heap)) return heap;
  }
  if (heap >= most || !passes(most)) return 0;
  return between(heap, most);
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
  /** The app needs no more than `main` and `allowance` (`NOISE_MB`): its median least heap no higher. */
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
 * Where `compareSides` searches a side's least heap from, once `main`'s under the first seed is found (`first`): the
 * plant, which holds `PLANT_MB` beside `main`'s reading, from `first` and that — where it should lie —, every other
 * side from `first`. From `first` the plant walked up a step at a time, each a run at the edge of its heap; the same
 * answer in fewer runs (`leastNear`). Until 2026-12-15 it started at `first` too.
 */
export function searchedFrom(side: Side | "plant", first: number): number {
  return side === "plant" ? first + PLANT_MB() : first;
}

/**
 * Each side's least heap under each of `SEEDS`, on a ladder of `step` MB, and
 * whether the app needs no more than `main` and `allowance` MB, by the median.
 * `main`'s least heap under the first seed is searched from the bottom, every
 * other from it (`leastNear`): under the seeds they lie a step or two apart.
 */
export function compareSides(sides: Sides, file: string, shell: string, reader: string, most: number, step = STEP_MB, allowance = 0, seeds: readonly number[] = SEEDS, plant = false): Comparison & { plant?: Comparison } {
  const app: number[] = [];
  const main: number[] = [];
  const planted: number[] = [];
  // `plant`: beside the app, `main` holding `PLANT_MB` (the probe), under the same seeds against the same `main` — whether
  // the comparison sees an excess of that size at this note (coordination, 2026-12-07: where it does not, unchecked).
  const plantSides = plant ? probeSides(sides, "plant") : null;
  let first = 0;
  for (const seed of seeds) {
    for (const side of (plantSides ? ["main", "app", "plant"] : ["main", "app"]) as Array<Side | "plant">) {
      const passes = (heap: number) => (side === "plant" ? runSide(plantSides!, "app", file, heap, shell, reader, 300_000, seed) : runSide(sides, side, file, heap, shell, reader, 300_000, seed)).ok;
      const least = first > 0 ? leastNear(passes, most, searchedFrom(side, first), step) : leastOnLadder(passes, most, step);
      if (first === 0 && side === "main") first = least;
      (side === "app" ? app : side === "plant" ? planted : main).push(least);
    }
  }
  return { ...judgedSides(app, main, allowance), ...(plantSides ? { plant: judgedSides(planted, main, allowance) } : {}) };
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
