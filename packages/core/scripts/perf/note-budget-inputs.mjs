/* global process, console */
// The files the note budget's search and check read (`note-budget.ts` and every module it imports, by relative
// path), and the files beside them that change what they measure: the calibration, the dependencies and their
// patches, the workflow. The performance workflow runs the check only when a push changes one of them (and
// daily on main); this is its list, taken from the imports so that it cannot fall behind them. Every change of the
// lockfile counts: an update deep in the tree (`vfile`, `unist-util-*`, `zod`) moves what the readers hold without
// naming a parser package in the lines it changes.
//
//   node packages/core/scripts/perf/note-budget-inputs.mjs            # the list, one path a line
//   node packages/core/scripts/perf/note-budget-inputs.mjs --changed <base>   # "true" if a file of it differs from <base>
//   node packages/core/scripts/perf/note-budget-inputs.mjs --reference        # what the check compares with (env: EVENT, REF, BEFORE, PR_BASE, GIVEN, PROBE)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const ENTRY = resolve(ROOT, "packages/core/scripts/perf/note-budget.ts");
const BESIDE = ["packages/core/scripts/perf/noteBudgetShells.json", "packages/core/package.json", "package.json", "pnpm-lock.yaml", "patches/", ".github/workflows/perf.yml"];

function resolved(from, spec) {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(from), spec.replace(/\.(m?js)$/, ""));
  for (const end of ["", ".ts", ".tsx", ".mts", ".js", ".mjs", "/index.ts"]) {
    if (existsSync(base + end) && statSync(base + end).isFile()) return base + end;
  }
  return null;
}

export function noteBudgetInputs() {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:import|export)[^"']*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const next = resolved(file, match[1] ?? match[2]);
      if (next) walk(next);
    }
  };
  walk(ENTRY);
  return [...[...seen].map((file) => relative(ROOT, file)).sort(), ...BESIDE];
}

/**
 * What the note budget check compares the app's readers with (the performance workflow's job "Note budget inputs
 * changed"): a state named by hand, a pull request's base, on a push to main the state before it (what the landing
 * added), in the daily run the newest release tag, else main. Main compared with main judged noise (2026-12-10:
 * `origin/main` fetched on main itself, red at one step of the ladder).
 */
export function referenceOf({ event, ref, before, prBase, given, newestRelease }) {
  if (given) return given;
  if (event === "pull_request" && prBase) return prBase;
  if (event === "push" && ref === "refs/heads/main" && before && !/^0+$/.test(before)) return before;
  if (event === "schedule" && newestRelease) return newestRelease;
  return "origin/main";
}

/** Whether the check would compare a state with itself: the core's sources are the same tree (a probe does on purpose). */
export function comparesWithItself({ referenceCore, headCore, probe }) {
  return !probe && referenceCore === headCore;
}

const args = process.argv.slice(2);
// Run as a script only: a test imports the rules above.
const asScript = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const git = (...rest) => execFileSync("git", rest, { cwd: ROOT, encoding: "utf8" }).trim();
if (!asScript) {
  // Imported: nothing to print.
} else if (args[0] === "--reference") {
  // `--reference`: prints `reference=<sha>` and `same=<true|false>` for $GITHUB_OUTPUT, from the event in the environment.
  const env = process.env;
  const newestRelease = git("tag", "--list", "v[0-9]*", "--sort=-v:refname").split("\n")[0] || "";
  let reference = referenceOf({ event: env.EVENT, ref: env.REF, before: env.BEFORE, prBase: env.PR_BASE, given: env.GIVEN, newestRelease });
  try {
    git("cat-file", "-e", `${reference}^{commit}`);
  } catch {
    // A forced push names a commit the clone does not have: then main.
    reference = "origin/main";
  }
  const sha = git("rev-parse", `${reference}^{commit}`);
  const same = comparesWithItself({ referenceCore: git("rev-parse", `${sha}:packages/core/src`), headCore: git("rev-parse", "HEAD:packages/core/src"), probe: env.PROBE });
  console.error(same ? `HEAD has the core of ${reference} (${sha}): the check would compare a state with itself; it does not run and judges nothing` : `the note budget check compares with ${reference} (${sha})`);
  console.log(`reference=${sha}`);
  console.log(`same=${same}`);
} else if (args[0] === "--changed") {
  const changed = execFileSync("git", ["diff", "--name-only", args[1], "HEAD"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  const inputs = noteBudgetInputs();
  const hit = changed.filter((path) => inputs.some((input) => (input.endsWith("/") ? path.startsWith(input) : path === input)));
  for (const path of hit) console.error(`changed: ${path}`);
  console.log(hit.length > 0 ? "true" : "false");
} else {
  console.log(noteBudgetInputs().join("\n"));
}
