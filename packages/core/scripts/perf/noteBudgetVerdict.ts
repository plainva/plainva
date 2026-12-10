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
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { FINE_STEP_MB, NOISE_MB, PLANT_MB } from "./heapSides.ts";

/** One reader of one form at its threshold, on one Node version. */
export interface FormResult {
  node: string;
  shell: string;
  form: string;
  parse: string;
  /** MB the app needs more than `main`, by the median of the seeds. */
  more: number;
  /** MB the probe `plant` needs more than `main` there; null where it was not measured. */
  plantMore: number | null;
  /** The probe in the app's place, if any (a probe's run judges the probe). */
  probe?: string | null;
  /** The least heaps by the median (0: not read under the shell's heap at all); absent in results of before 2026-12-08. */
  app?: number;
  main?: number;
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
   * Per form seen on both versions, the least excess that could have turned it red: an excess shows in the
   * comparison as the plant does, `PLANT_MB` as `plantMore`, and red is over `NOISE_MB` on both versions.
   */
  limits: string[];
  /** Versions every form should have been read on and were not. */
  missing: string[];
  green: boolean;
}

/** The versions every result is expected on. */
export const NODE_VERSIONS = ["22", "24"];

const key = (result: FormResult) => `${result.shell} ${result.form} ${result.parse}`;

export function verdictOf(results: readonly FormResult[], versions: readonly string[] = NODE_VERSIONS): Verdict {
  const byKey = new Map<string, Map<string, FormResult>>();
  for (const result of results) {
    const at = byKey.get(key(result)) ?? new Map<string, FormResult>();
    at.set(result.node, result);
    byKey.set(key(result), at);
  }
  const red: string[] = [];
  const yellow: string[] = [];
  const missing = new Set<string>();
  const unchecked: Record<string, string[]> = Object.fromEntries(versions.map((version) => [version, [] as string[]]));
  const mainFails: Record<string, string[]> = Object.fromEntries(versions.map((version) => [version, [] as string[]]));
  const limits: string[] = [];
  for (const [name, at] of [...byKey].sort(([a], [b]) => a.localeCompare(b))) {
    for (const version of versions) if (!at.has(version)) missing.add(`${name} on Node ${version}`);
    const over = versions.filter((version) => (at.get(version)?.more ?? 0) > NOISE_MB);
    const numbers = versions.map((version) => `Node ${version}: ${at.has(version) ? `+${at.get(version)!.more}` : "not read"}`).join(", ");
    if (over.length === versions.length) red.push(`${name} needs more than main and ${NOISE_MB} MB on every Node version (${numbers})`);
    else if (over.length > 0) yellow.push(`${name} only on Node ${over.join(", ")} (${numbers})`);
    const seen: number[] = [];
    for (const version of versions) {
      const result = at.get(version);
      if (!result || result.probe) continue;
      if (result.main === 0) {
        mainFails[version].push(`${name} (the app ${result.app ? `${result.app} MB` : "not read either"})`);
        continue;
      }
      // A plant `main` no longer reads under the shell's heap at all (+Infinity) is seen: an excess of its size fails.
      if (result.plantMore === null || result.plantMore <= NOISE_MB || Number.isNaN(result.plantMore)) {
        unchecked[version].push(`${name}${result.plantMore === null ? " (plant not measured)" : ` (plant +${result.plantMore})`}`);
        continue;
      }
      seen.push(detectionLimit(result.plantMore));
    }
    if (seen.length === versions.length) limits.push(`${name}: from about ${Math.max(...seen)} MB`);
  }
  return { red, yellow, unchecked, mainFails, limits, missing: [...missing], green: red.length === 0 && missing.size === 0 };
}

/**
 * The least excess the comparison turns red at a form where the plant (`PLANT_MB`) shows as `plantMore`: it shows in
 * the same proportion, on the ladder's steps, and red is the first step over `NOISE_MB`.
 */
export function detectionLimit(plantMore: number): number {
  if (plantMore === Number.POSITIVE_INFINITY) return PLANT_MB();
  return Math.ceil(((NOISE_MB + FINE_STEP_MB) * PLANT_MB()) / plantMore);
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
 * Whether a run passes: without a probe, green; with the probe `plant` in the app's place, red (the check sees
 * it); with the probe `self` (main in the app's place), nothing red, as without a probe, and every form read on
 * every version. Until 2026-12-10 every probe had to turn red, so `self`, the A/A run, failed where it passed (run
 * 48628649360: nothing red, "FAILED, the probe is not seen").
 */
export function verdictPasses(verdict: Verdict, probe: string | null): boolean {
  if (probe === "plant") return verdict.red.length > 0;
  return verdict.green;
}

/** The verdict as lines for the log and the run's summary. */
export function verdictLines(verdict: Verdict, probe: string | null): string[] {
  const lines: string[] = [];
  if (probe === "plant") lines.push(`probe plant: ${verdict.red.length ? `red, as it must be (${verdict.red.length} readers)` : "NOT red — the check does not see it"}`);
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
  if (verdict.limits.length) lines.push(`seen on every version, red from an excess of: ${verdict.limits.join("; ")}`);
  const passes = verdictPasses(verdict, probe);
  lines.push(probe === "plant" ? (passes ? "verdict: the probe is seen" : "verdict: FAILED, the probe is not seen") : passes ? "verdict: green" : "verdict: FAILED");
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const folder = process.argv[2];
  const results: FormResult[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".json")) results.push(...(JSON.parse(readFileSync(full, "utf8")) as FormResult[]));
    }
  };
  walk(folder);
  const probe = results.find((result) => result.probe)?.probe ?? null;
  const verdict = verdictOf(results);
  for (const line of verdictLines(verdict, probe)) console.log(line);
  process.exit(verdictPasses(verdict, probe) ? 0 : 1);
}
