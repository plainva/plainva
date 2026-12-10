import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The runtime the table budget's weights were calibrated under (`table-budget.node-version`, one line: the major
 * version of Node). The heap a table takes differs between versions of V8, so the gate measures under the same one:
 * the performance workflow sets its Node from this file (`node-version-file`), and `--hunt`, `--check` and
 * `--calibrate` refuse to run under another (table seed 777756, 2026-12-09: the gate ran under Node 22 against weights
 * calibrated under Node 24). Calibrating anew under another runtime changes this file in the same commit.
 */
export const CALIBRATED_NODE = Number(readFileSync(fileURLToPath(new URL("./table-budget.node-version", import.meta.url)), "utf8").trim());

/** Why a measurement under `version` (as `process.versions.node`) does not stand for the calibrated one, or null. */
export function runtimeRefusal(version: string, calibrated: number = CALIBRATED_NODE): string | null {
  const major = Number(version.split(".")[0]);
  return major === calibrated ? null : `the table budget was calibrated under Node ${calibrated}; this is Node ${version}. Run it under Node ${calibrated}, or calibrate anew and change scripts/perf/table-budget.node-version with the weights (--any-runtime: a measurement for comparison only)`;
}
