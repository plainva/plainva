#!/usr/bin/env node
/**
 * The core's tests in groups the CI runs side by side (`ci.yml`, job `unit`).
 * The sweeps (`test/sweep.ts`) — calibrations, readings under a capped heap,
 * random notes by the thousand — take minutes a file; in one job the core took
 * 27 minutes, against some five on `main` before them. Each heavy file is named
 * in one group here, by its time in the CI; `rest` is every file no group
 * names, so a new file is never left out. Every group runs every test of its
 * files, the sweeps with them.
 *
 *     node scripts/test-group.mjs <a|b|c|rest>
 */
import { spawnSync } from "node:child_process";
import process from "node:process";

export const GROUPS = {
  // Seconds in the CI (2026-12-01, run 46735056851), the files split where one alone took longer than a group.
  a: ["test/note-budget-mixed-phone.test.ts", "test/note-budget-reach.test.ts", "test/budget-reach-bound.test.ts", "test/note-budget-differential.test.ts", "test/note-budget-pieces.test.ts"],
  b: ["test/note-budget-mixed-desktop.test.ts", "test/note-budget.test.ts", "test/block-stage.test.ts", "test/note-budget-headings-in-items.test.ts", "test/note-budget-claims.test.ts", "test/note-budget-trees.test.ts", "test/micromark-text-patch.test.ts"],
  c: ["test/note-budget-found.test.ts", "test/note-budget-found-tables.test.ts", "test/inline-parse-budget.test.ts", "test/workspace-invariants.test.ts", "test/vault-indexer-read-ahead.test.ts", "test/note-budget-judged-forms.test.ts", "test/definitionReach.test.ts"],
};

/** The vitest arguments of a group: its files, or — for `rest` — every file but those the groups name. */
export function groupArgs(name) {
  if (name === "rest") return Object.values(GROUPS).flat().flatMap((file) => ["--exclude", file]);
  const files = GROUPS[name];
  if (!files) throw new Error(`no group ${name}: ${[...Object.keys(GROUPS), "rest"].join(", ")}`);
  return files;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const run = spawnSync("npx", ["vitest", "run", ...groupArgs(process.argv[2])], { stdio: "inherit" });
  process.exit(run.status ?? 1);
}
