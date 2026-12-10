// Prints the turbo filters for the packages whose shared inputs (scripts/shared-inputs.json) changed against a ref:
// `node scripts/shared-inputs.mjs HEAD` → `--filter=desktop --filter=mobile`, or nothing. Used by .husky/pre-commit
// (against HEAD, the working tree as turbo's ...[HEAD]) and .husky/pre-push (against origin/main).
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const sharedInputs = () => JSON.parse(readFileSync(new URL("./shared-inputs.json", import.meta.url), "utf8")).inputs;

/** A pattern of the map as a test on a repository path: `**` any depth, `*` within one name. */
export const matcher = (pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*")}$`);

export function packagesFor(changed, inputs = sharedInputs()) {
  const out = new Set();
  for (const [pattern, packages] of Object.entries(inputs)) if (changed.some((path) => matcher(pattern).test(path))) for (const p of packages) out.add(p);
  return [...out].sort();
}

// Started as a script, not imported: compared as resolved paths (review daily-icon-nachzug-2-2, S1), since a URL and a
// path never match on Windows, nor for a path with a space, an umlaut or `%`, nor through a symbolic link.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const ref = process.argv[2] ?? "HEAD";
  // Both paths of a move (S2): with rename detection git names only the new one, and a file moved out of a pattern
  // of the list chose nothing.
  const changed = execFileSync("git", ["diff", "--no-renames", "--name-only", ref, "--", "scripts"], { encoding: "utf8" }).split("\n").filter(Boolean);
  process.stdout.write(packagesFor(changed).map((p) => `--filter=${p}`).join(" "));
}
