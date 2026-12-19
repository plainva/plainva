/**
 * The note budget check's verdict over Node versions (coordination, 2026-12-07,
 * the memory gate's points 3 and 4). Each group of the check on the phone runs
 * on Node 22 and on Node 24 and writes, for every form and reader, what the
 * app needs more than `main` at the form's threshold and what the probe
 * `plant` needs more there (`note-budget.ts --check --results`). Here:
 *
 * - a reader needs more than `main` and `NOISE_MB` (an excess) only where it
 *   does so at the same form on both versions — red; on one version only it is
 *   named, "only on Node N" — yellow;
 * - a form at which the plant is not seen (it needs no more than `main` and
 *   `NOISE_MB`) is unchecked on that version: the comparison could not have
 *   seen an excess the size of the plant there. Unchecked forms are counted
 *   and named per version; a run is green only where every judged form sees
 *   the plant on both versions or stands in that list;
 * - with the probe `plant` in the app's place, the same rule must turn red;
 *   with the probe `self` (main in the app's place) nothing may.
 *
 * Why a form may hide the plant (Node 22): under `--predictable` V8 12.4 marks
 * incrementally in no steps until the heap is at its limit, so a reading's
 * least heap depends on when its first marking begins; 8 MB held from the
 * start begin it earlier, and the reading needs less (trace of run
 * 47765027621, prose at its threshold: `main` 70 MB, with the plant 62).
 *
 *     tsx scripts/perf/noteBudgetVerdict.ts <folder of results/*.json>
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NOISE_MB, PLANT_MB } from "./heapSides.ts";

/** One reader of one form at its threshold, on one Node version. */
export interface FormResult {
  node: string;
  shell: string;
  form: string;
  parse: string;
  /**
   * MB the app needs more than `main`, by the median of the seeds: infinite where only `main` reads the note under the
   * shell's heap. Written as a string where it is not finite (`resultsJson`): JSON has no infinity, and
   * `JSON.stringify` writes null, which the verdict read as 0 — a reader that did not read at all was green (review of
   * the memory gate, round one, H1: run 48543756149, tablewiki10 on Node 24). Null in results of before 2026-12-11.
   */
  more: number | string | null;
  /** MB the probe `plant` needs more than `main` there; null where it was not measured. Written like `more`. */
  plantMore: number | string | null;
  /** The plant's least heaps by the median, where it was measured (0: not read under the shell's heap). */
  plantApp?: number;
  plantMain?: number;
  /** The probe in the app's place, if any (a probe's run judges the probe). */
  probe?: string | null;
  /** The least heaps by the median (0: not read under the shell's heap at all); absent in results of before 2026-12-08. */
  app?: number;
  main?: number;
  /**
   * Where each side took its libraries from (`librariesOf`, `heapSides.ts`): micromark's version and patch on each
   * side, and why the dependencies were not compared where the reference's own installation was demanded
   * (`dependencyFault`). A reader with a fault is missing, never green. Absent in results of before 2026-12-18.
   */
  dependencies?: { app: string | null; main: string | null; fault: string | null };
}

export interface Verdict {
  red: string[];
  yellow: string[];
  /** Per Node version, the forms (`form parse`) at which the plant was not seen. */
  unchecked: Record<string, string[]>;
  /**
   * Per Node version, the forms `main` does not read at their threshold under the shell's heap at all: there is
   * nothing to compare with, the app reads them (with the MB named). Not unchecked — the plant beside `main` is not
   * read either — and no excess can stand there (review of L14, round nine: links, embeds and three table forms were
   * named blind on both versions; `main` fails there).
   */
  mainFails: Record<string, string[]>;
  /**
   * The readers at which the plant (`PLANT_MB`) showed over `NOISE_MB` on every version in this run: there an
   * excess of the plant's size turned red in this run. Measured, not extrapolated: no smaller excess is claimed,
   * and the next run may show the same excess on one version only (yellow; probe plant, run 48637701589:
   * tables50 tree +8 on Node 22, +0 on Node 24).
   */
  seen: string[];
  /**
   * What should have been judged and was not: a reader not read on a version, a group that left no result (its
   * job died or ran out of time), a result without a number. None of these is ever green.
   */
  missing: string[];
  green: boolean;
}

/** The versions every result is expected on. */
export const NODE_VERSIONS = ["22", "24"];

const key = (result: FormResult) => `${result.shell} ${result.form} ${result.parse}`;

/** A number of a result as read from its file: a string for what JSON cannot hold (`resultsJson`); null where none. */
export function numberOf(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (value === "Infinity") return Number.POSITIVE_INFINITY;
  if (value === "-Infinity") return Number.NEGATIVE_INFINITY;
  if (value === "NaN") return Number.NaN;
  return null;
}

/** Results as the check writes them for the verdict: a number JSON cannot hold (infinite, NaN) as its string. */
export function resultsJson(results: readonly FormResult[]): string {
  return JSON.stringify(results, (_key, value: unknown) => (typeof value === "number" && !Number.isFinite(value) ? String(value) : value), 1);
}

/**
 * What one reader on one version says, as the verdict reads it: the app does not read the note at its threshold
 * under the shell's heap (least heap 0: out of memory, a dead child, over its time at every step of the ladder) —
 * red, as on `main` before the verdict over versions; `main` does not read it and the app does — nothing to compare;
 * no number — missing; else the MB more than `main`.
 */
type Reading = { kind: "excess"; more: number } | { kind: "blind" } | { kind: "mainFails" } | { kind: "noNumber"; why: string };
function readingOf(result: FormResult): Reading {
  // A comparison of the dependencies that is none: what the numbers say is not what the check claims to compare.
  if (result.dependencies?.fault) return { kind: "noNumber", why: `not compared: ${result.dependencies.fault}` };
  const app = numberOf(result.app);
  const main = numberOf(result.main);
  if (app === 0) return { kind: "blind" };
  if (main === 0) return { kind: "mainFails" };
  const more = numberOf(result.more);
  // Results of before 2026-12-11 wrote an infinite excess as null; with both least heaps the reading is known.
  if (more === null && app !== null && main !== null && app > 0 && main > 0) return { kind: "excess", more: app - main };
  if (more === null || !Number.isFinite(more)) return { kind: "noNumber", why: `more ${String(result.more)}, app ${String(result.app)}, main ${String(result.main)}` };
  return { kind: "excess", more };
}

/** What the plant beside the app showed more than `main`: infinite where `main`'s reader with it does not read at all. */
function plantOf(result: FormResult): number | null {
  const more = numberOf(result.plantMore);
  if (more !== null) return more;
  const app = numberOf(result.plantApp);
  const main = numberOf(result.plantMain);
  if (app === 0 && main !== null && main > 0) return Number.POSITIVE_INFINITY;
  return null;
}

/**
 * The readers the check should have judged: every form of the shell's calibration (`noteBudgetShells.json`), or the
 * forms named, at each of its readers. A group that left no result is missing from the results, not from this.
 */
export function expectedReaders(shell: string, calibration: { parses: string[]; forms: Record<string, unknown> }, only: readonly string[] | null = null): string[] {
  // A form named that the calibration does not know is an error: measured nothing is never green (review of the
  // memory gate, round two, F6: `check_forms` with a typo judged no reader and said green).
  const unknown = (only ?? []).filter((form) => !(form in calibration.forms));
  if (unknown.length) throw new Error(`no form ${unknown.join(", ")} in the ${shell}'s calibration (noteBudgetShells.json)`);
  return Object.keys(calibration.forms)
    .filter((form) => !only || only.includes(form))
    .flatMap((form) => calibration.parses.map((parse) => `${shell} ${form} ${parse}`));
}

export function verdictOf(results: readonly FormResult[], versions: readonly string[] = NODE_VERSIONS, expected: readonly string[] = []): Verdict {
  const byKey = new Map<string, Map<string, FormResult>>();
  for (const result of results) {
    const at = byKey.get(key(result)) ?? new Map<string, FormResult>();
    at.set(result.node, result);
    byKey.set(key(result), at);
  }
  const red: string[] = [];
  const yellow: string[] = [];
  const missing: string[] = [];
  const unchecked: Record<string, string[]> = Object.fromEntries(versions.map((version) => [version, [] as string[]]));
  const mainFails: Record<string, string[]> = Object.fromEntries(versions.map((version) => [version, [] as string[]]));
  const seen: string[] = [];
  // Nothing judged is never green: no result and nothing expected (no form, no group that wrote) says so.
  if (byKey.size === 0 && expected.length === 0) missing.push("every reader (no result, and none expected)");
  for (const name of expected) if (!byKey.has(name)) missing.push(`${name} on every Node version (no result: its group did not finish)`);
  for (const [name, at] of [...byKey].sort(([a], [b]) => a.localeCompare(b))) {
    const readings = new Map<string, Reading>();
    for (const version of versions) {
      const result = at.get(version);
      if (!result) missing.push(`${name} on Node ${version}`);
      else readings.set(version, readingOf(result));
    }
    const blind = versions.filter((version) => readings.get(version)?.kind === "blind");
    // Where `main` does not read it either, the text says so: still red, the app does not read at its threshold.
    const mainBlind = blind.filter((version) => numberOf(at.get(version)?.main) === 0);
    for (const version of versions) {
      const reading = readings.get(version);
      if (reading?.kind === "noNumber") missing.push(`${name} on Node ${version} (no number: ${reading.why})`);
    }
    const excessOn = (version: string) => {
      const reading = readings.get(version);
      return reading?.kind === "excess" ? reading.more : null;
    };
    const numbers = versions
      .map((version) => {
        const reading = readings.get(version);
        const said = !reading ? "not read" : reading.kind === "excess" ? `+${reading.more}` : reading.kind === "blind" ? "the app does not read it" : reading.kind === "mainFails" ? "main does not read it" : "no number";
        return `Node ${version}: ${said}`;
      })
      .join(", ");
    const over = versions.filter((version) => (excessOn(version) ?? Number.NEGATIVE_INFINITY) > NOISE_MB);
    if (blind.length > 0) red.push(`${name}: the app does not read it at its threshold under the shell's heap on Node ${blind.join(", ")}, ${mainBlind.length === blind.length ? "nor does main" : mainBlind.length ? `nor does main on Node ${mainBlind.join(", ")}` : "main does"} (${numbers})`);
    else if (over.length === versions.length) red.push(`${name} needs more than main and ${NOISE_MB} MB on every Node version (${numbers})`);
    else if (over.length > 0) yellow.push(`${name} only on Node ${over.join(", ")} (${numbers})`);
    let seenOn = 0;
    for (const version of versions) {
      const result = at.get(version);
      const reading = readings.get(version);
      if (!result || !reading || result.probe) continue;
      if (reading.kind === "mainFails") {
        mainFails[version].push(`${name} (the app ${numberOf(result.app)} MB)`);
        continue;
      }
      if (reading.kind !== "excess") continue;
      const plant = plantOf(result);
      // A plant `main` no longer reads under the shell's heap at all (+Infinity) is seen: an excess of its size fails.
      if (plant === null || Number.isNaN(plant) || plant <= NOISE_MB) {
        unchecked[version].push(`${name}${plant === null ? " (plant not measured)" : ` (plant +${plant})`}`);
        continue;
      }
      seenOn += 1;
    }
    if (seenOn === versions.length) seen.push(name);
  }
  return { red, yellow, unchecked, mainFails, seen, missing, green: red.length === 0 && missing.length === 0 };
}

/**
 * Forms whose check takes most of a group's time alone: `tablecols20` took 67 of the 85 minutes of its group on the
 * phone, Node 22 (run 47778182962), and on a runner some 1.4 times slower its group ran into the job's 120 minutes
 * (run 47894053724) — the verdict then missed every form of that group. Each gets one of the last groups to itself.
 */
export const CHECKED_ALONE = ["tablecols20"];

/**
 * The group (1..`parts`) each form of a shell's calibration is checked in (`note-budget.ts --check --group k/n`):
 * a form of `CHECKED_ALONE` has one of the last groups to itself, every other goes round the others in the
 * calibration's order. With one group, every form is in it.
 */
export function checkGroups(forms: readonly string[], parts: number): Map<string, number> {
  const alone = forms.filter((form) => CHECKED_ALONE.includes(form)).slice(0, Math.max(0, parts - 1));
  const shared = parts - alone.length;
  const groups = new Map<string, number>();
  forms.filter((form) => !alone.includes(form)).forEach((form, i) => groups.set(form, (i % shared) + 1));
  alone.forEach((form, i) => groups.set(form, shared + i + 1));
  return groups;
}

/**
 * Whether a run passes: without a probe, green; with the probe `plant` or `blind` in the app's place, red (the
 * check sees it) with nothing missing; with the probe `self` (main in the app's place), nothing red, as without a
 * probe, and every form read on every version. Until 2026-12-10 every probe had to turn red, so `self`, the A/A run, failed where it passed (run
 * 48628649360: nothing red, "FAILED, the probe is not seen").
 */
export function verdictPasses(verdict: Verdict, probe: string | null): boolean {
  // A probe that must turn red (`plant`, `blind`) passes where it does and nothing that should have been judged is
  // missing; `self` and a run without a probe where the verdict is green (no red, nothing missing).
  if (probe === "plant" || probe === "blind") return verdict.red.length > 0 && verdict.missing.length === 0;
  return verdict.green;
}

/** The verdict as lines for the log and the run's summary. */
export function verdictLines(verdict: Verdict, probe: string | null): string[] {
  const lines: string[] = [];
  const mustRed = probe === "plant" || probe === "blind";
  if (mustRed) lines.push(`probe ${probe}: ${verdict.red.length ? `red, as it must be (${verdict.red.length} readers)` : "NOT red — the check does not see it"}`);
  else if (probe) lines.push(`probe ${probe}: ${verdict.red.length ? `RED where it compares main with main (${verdict.red.length} readers): the comparison judges noise` : "nothing red, as it must be"}`);
  for (const line of verdict.red) lines.push(`RED     ${line}`);
  for (const line of verdict.yellow) lines.push(`yellow  ${line}`);
  for (const line of verdict.missing) lines.push(`MISSING ${line}`);
  for (const [version, forms] of Object.entries(verdict.unchecked)) {
    lines.push(`unchecked on Node ${version}: ${forms.length}${forms.length ? ` — ${forms.join("; ")}` : ""}`);
  }
  for (const [version, forms] of Object.entries(verdict.mainFails)) {
    if (forms.length) lines.push(`main does not read at the threshold on Node ${version}: ${forms.length} — ${forms.join("; ")}`);
  }
  for (const [version, forms] of Object.entries(verdict.unchecked)) {
    if (forms.length) lines.push(`where unchecked on Node ${version}, an excess there can at most be yellow (seen on the other version only)`);
  }
  if (verdict.seen.length) lines.push(`the plant (${PLANT_MB()} MB) showed on every version, in this run, at: ${verdict.seen.join("; ")}`);
  const passes = verdictPasses(verdict, probe);
  lines.push(mustRed ? (passes ? "verdict: the probe is seen" : verdict.red.length ? "verdict: FAILED, readers are missing" : "verdict: FAILED, the probe is not seen") : passes ? "verdict: green" : "verdict: FAILED");
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  // tsx scripts/perf/noteBudgetVerdict.ts <folder of results> [--shell phone] [--forms a,b] [--probe self|plant|blind]
  // The readers expected come from the shell's calibration (the forms named, if any): a group that left no result,
  // or no results at all, is missing, never green.
  const args = process.argv.slice(3);
  const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] || null : null);
  const folder = process.argv[2];
  const results: FormResult[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".json")) results.push(...(JSON.parse(readFileSync(full, "utf8")) as FormResult[]));
    }
  };
  if (existsSync(folder)) walk(folder);
  const shell = flag("--shell") ?? "phone";
  const shells = JSON.parse(readFileSync(new URL("./noteBudgetShells.json", import.meta.url), "utf8")).shells as Record<string, { parses: string[]; forms: Record<string, unknown> }>;
  if (!shells[shell]) throw new Error(`no shell ${shell} in noteBudgetShells.json`);
  const expected = expectedReaders(shell, shells[shell], flag("--forms")?.split(",") ?? null);
  const probe = flag("--probe") ?? results.find((result) => result.probe)?.probe ?? null;
  const verdict = verdictOf(results, NODE_VERSIONS, expected);
  for (const line of verdictLines(verdict, probe)) console.log(line);
  process.exit(verdictPasses(verdict, probe) ? 0 : 1);
}
