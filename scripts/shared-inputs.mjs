// Prints the turbo filters for the packages whose shared inputs (scripts/shared-inputs.json) changed against a ref:
// `node scripts/shared-inputs.mjs HEAD` → `--filter=desktop --filter=mobile`, or nothing. Used by .husky/pre-commit
// (against HEAD, the working tree as turbo's ...[HEAD]) and .husky/pre-push (against origin/main).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const sharedInputs = () => JSON.parse(readFileSync(new URL("./shared-inputs.json", import.meta.url), "utf8")).inputs;

/** A pattern of the map as a test on a repository path: `**` any depth, `*` within one name. */
export const matcher = (pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*")}$`);

export function packagesFor(changed, inputs = sharedInputs()) {
  const out = new Set();
  for (const [pattern, packages] of Object.entries(inputs)) if (changed.some((path) => matcher(pattern).test(path))) for (const p of packages) out.add(p);
  return [...out].sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ref = process.argv[2] ?? "HEAD";
  const changed = execFileSync("git", ["diff", "--name-only", ref, "--", "scripts"], { encoding: "utf8" }).split("\n").filter(Boolean);
  process.stdout.write(packagesFor(changed).map((p) => `--filter=${p}`).join(" "));
}
