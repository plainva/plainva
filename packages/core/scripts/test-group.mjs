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
 *     node scripts/test-group.mjs <a|b|c|d|e|f|rest>
 */
import { spawnSync } from "node:child_process";
import process from "node:process";

export const GROUPS = {
  // Seconds a file took in the CI with three more heavy files beside it (2026-12-02, run 46843168378): about twice its
  // time alone. Six groups of some 1 400 such seconds, each about ten minutes.
  a: ["test/note-budget.test.ts", "test/note-budget-pieces.test.ts", "test/note-budget-trees.test.ts", "test/micromark-text-patch.test.ts"],
  b: ["test/note-budget-judged-forms.test.ts", "test/budget-reach-bound.test.ts", "test/definitionReach.test.ts"],
  // The calibrated forms of each shell, a file of their own since round eight of the review of L14: in `note-budget`
  // they took group a to 15 minutes, past `main`'s longest job (13.4); the two groups with the most room take them.
  // Round nine: c with the desktop's calibrated forms and the block stage took 15.5 minutes (run 47772777091; each of
  // the two some 650 s beside three more heavy files), a and f 4.1 and 4.6 — each of those two takes one of them.
  // Round ten: a with the desktop's calibrated forms took 13.5 minutes (run 48057768287), c 4.8: they move to c.
  c: ["test/note-budget-reach.test.ts", "test/note-budget-claims.test.ts", "test/note-budget-calibrated-desktop.test.ts"],
  d: ["test/note-budget-found.test.ts", "test/note-budget-found-tables.test.ts", "test/vault-indexer-read-ahead.test.ts", "test/note-budget-calibrated-phone.test.ts"],
  e: ["test/note-budget-mixed-desktop.test.ts", "test/note-budget-mixed-phone.test.ts", "test/workspace-invariants.test.ts"],
  f: ["test/note-budget-differential.test.ts", "test/inline-parse-budget.test.ts", "test/note-budget-headings-in-items.test.ts", "test/block-stage.test.ts"],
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
