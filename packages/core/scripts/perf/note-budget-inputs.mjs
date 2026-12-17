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
//   node packages/core/scripts/perf/note-budget-inputs.mjs --reference        # what the check compares with, and its jobs (env: EVENT, REF, BEFORE, PR_BASE, GIVEN, PROBE)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const ENTRY = resolve(ROOT, "packages/core/scripts/perf/note-budget.ts");
// `heapChild.ts`, the measuring child of both sides, is named by path in `heapSides.ts`, not imported.
const BESIDE = ["packages/core/scripts/perf/heapChild.ts", "packages/core/scripts/perf/noteBudgetShells.json", "packages/core/package.json", "package.json", "pnpm-lock.yaml", "patches/", ".github/workflows/perf.yml"];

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

/**
 * Whether the check would compare a state with itself: no budget input (`noteBudgetInputs`: the core's modules the
 * check reads, the calibration, the lockfile, the patches, the workflow) differs between the two. A probe compares
 * a state with itself on purpose. Until 2026-12-11 only `packages/core/src` was compared, so a branch that changed the
 * lockfile or the micromark patch alone went unchecked (review of the memory gate, round one, F3).
 */
export function comparesWithItself({ differing, probe }) {
  return !probe && differing.length === 0;
}

/**
 * Whether the check compares with its reference, and why not: nothing differs, or on a branch or in a pull request
 * (run rule A). A probe always compares. A change of the dependencies alone (the lockfile, the patches) is compared:
 * the reference is bundled with its own installation (`heapSides.ts`, `modulesOf`; the workflow installs it). Until
 * 2026-12-15 both sides took this state's `node_modules`, and such a change was not compared (review of the memory
 * gate, round two, F1).
 */
export function comparisonOf({ differing, probe, onBranch = false }) {
  if (probe) return { compare: true, why: "a probe" };
  if (differing.length === 0) return { compare: false, why: "no budget input differs" };
  // Run rule A (maintainer, 2026-12-11): on a branch or a pull request the comparison does not run by itself, some
  // 25 runner hours a push; it runs with the landing on main (against the state before it) or by hand.
  if (onBranch) return { compare: false, why: "on a branch or a pull request the comparison runs with the landing on main (against the state before it) or by hand (workflow_dispatch)" };
  return { compare: true, why: `budget inputs that differ: ${differing.join(", ")}` };
}

/**
 * What `--reference` prints, from the event and a repository (`git`: tags, whether a commit exists, its sha, the
 * paths that differ from HEAD). A state named by hand that is not in the clone is an error, never a quiet comparison
 * with another; a state before a forced push falls back to main, said.
 */
export function referenceFor(env, git) {
  const newestRelease = newestReleaseOf(git.tags());
  let reference = referenceOf({ event: env.EVENT, ref: env.REF, before: env.BEFORE, prBase: env.PR_BASE, given: env.GIVEN, newestRelease });
  const said = [];
  if (!git.exists(reference)) {
    if (env.GIVEN) throw new Error(`check_base ${env.GIVEN} is not a commit in this clone: the note budget check has nothing to compare with`);
    said.push(`${reference} is not in this clone (a forced push?): the note budget check compares with origin/main`);
    reference = "origin/main";
  }
  const sha = git.sha(reference);
  const onBranch = env.EVENT === "pull_request" || (env.EVENT === "push" && env.REF !== "refs/heads/main");
  const { compare, why } = comparisonOf({ differing: inputsAmong(git.differing(sha)), probe: env.PROBE, onBranch });
  said.push(compare ? `the note budget check compares with ${reference} (${sha}); ${why}` : `the note budget check does not compare with ${reference} (${sha}): ${why}; the absolute checks run`);
  // Lean only where it does not compare because of the run rule: on a branch or in a pull request.
  const lean = !compare && onBranch;
  if (lean) said.push("on a branch or in a pull request the phone's absolute checks run on Node 22 only; on Node 24 they run on main with the landing and daily");
  return { reference, sha, compare, why, said, lean, matrix: checkMatrix({ lean }), notice: noticeOf({ compare, why, lean }) };
}

/**
 * The run's notice where the check does not compare (the workflow's annotation, one line): why, what runs instead,
 * and on a branch that the phone's absolute checks run on Node 22 only — said in the annotation itself, not only in
 * the inputs job's log (review of the memory gate's fourth part, round one, F5). Null where it compares.
 */
export function noticeOf({ compare, why, lean }) {
  if (compare) return null;
  const nodes = lean ? ", on the phone on Node 22 only (Node 24 on main with the landing and daily)" : "";
  return `not compared: ${why}. There is no verdict over Node versions; the absolute checks (at it x 1.05 or its calibrated ratio with the budget off, 3 x and 10 x, the ratio, the scan's time) run${nodes}`;
}

/** The check's groups per shell, and the Node versions it runs on (`checkMatrix`). */
export const CHECK_GROUPS = { phone: 12, desktop: 6 };
export const CHECK_NODES = ["22", "24"];

/**
 * The jobs of the note budget check (`notes-check` in the performance workflow), one per shell, group and Node
 * version. In full where it compares (on main per landing, daily, by hand): the phone's twelve groups on Node 22 and
 * on Node 24 (the verdict judges the comparison over both), the desktop's six on Node 22. `lean` — on a branch or in a
 * pull request, where it does not compare (run rule A) — runs the phone's absolute checks on Node 22 only, the
 * version the calibration was measured on: what Node 24 adds there is checked on main with the landing, both versions,
 * and daily.
 */
export function checkMatrix({ lean = false } = {}) {
  const jobs = [];
  for (const node of lean ? ["22"] : CHECK_NODES) for (let group = 1; group <= CHECK_GROUPS.phone; group++) jobs.push({ shell: "phone", groups: CHECK_GROUPS.phone, group, node });
  for (let group = 1; group <= CHECK_GROUPS.desktop; group++) jobs.push({ shell: "desktop", groups: CHECK_GROUPS.desktop, group, node: "22" });
  return jobs;
}

/** The budget inputs among changed paths. */
export function inputsAmong(changed, inputs = noteBudgetInputs()) {
  return changed.filter((path) => inputs.some((input) => (input.endsWith("/") ? path.startsWith(input) : path === input)));
}

/** A release tag: `vX.Y.Z`, nothing after it. */
export const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;

/**
 * The newest release among tags: `vX.Y.Z` only (no `mobile-v…`, no pre-release), by version, not by name
 * (`v0.9.10` after `v0.9.9`).
 */
export function newestReleaseOf(tags) {
  const releases = tags.filter((tag) => RELEASE_TAG.test(tag));
  const parts = (tag) => tag.slice(1).split(".").map(Number);
  releases.sort((a, b) => {
    const [x, y] = [parts(a), parts(b)];
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  });
  return releases[0] ?? "";
}

const args = process.argv.slice(2);
// Run as a script only: a test imports the rules above.
const asScript = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const git = (...rest) => execFileSync("git", rest, { cwd: ROOT, encoding: "utf8" }).trim();
if (!asScript) {
  // Imported: nothing to print.
} else if (args[0] === "--reference") {
  // `--reference`: prints `reference=<sha>`, `compare=<true|false>` and `why=<text>` for $GITHUB_OUTPUT, from the event
  // in the environment.
  const exists = (ref) => {
    try {
      git("cat-file", "-e", `${ref}^{commit}`);
      return true;
    } catch {
      return false;
    }
  };
  try {
    const { sha, compare, why, said, lean, matrix, notice } = referenceFor(process.env, {
      tags: () => git("tag", "--list").split("\n"),
      exists,
      sha: (ref) => git("rev-parse", `${ref}^{commit}`),
      differing: (sha) => git("diff", "--name-only", sha, "HEAD").split("\n").filter(Boolean),
    });
    for (const line of said) console.error(line);
    console.log(`reference=${sha}`);
    console.log(`compare=${compare}`);
    console.log(`why=${why}`);
    console.log(`lean=${lean}`);
    console.log(`matrix=${JSON.stringify({ include: matrix })}`);
    if (notice) console.log(`notice=${notice}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
} else if (args[0] === "--changed") {
  const changed = execFileSync("git", ["diff", "--name-only", args[1], "HEAD"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  const hit = inputsAmong(changed);
  for (const path of hit) console.error(`changed: ${path}`);
  console.log(hit.length > 0 ? "true" : "false");
} else {
  console.log(noteBudgetInputs().join("\n"));
}
