import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

/**
 * A crate copied under `apps/desktop/src-tauri/patches/` goes in without its
 * own `Cargo.lock` (docs/engineering/Dependency_Updates.md, "keyring: patched
 * manifest").
 *
 * Cargo never reads the lock file of a path dependency: the build resolves
 * from `apps/desktop/src-tauri/Cargo.lock` alone. GitHub's dependency graph
 * reads every `Cargo.lock` in the repository, though, and the lock that came
 * with keyring 3.6.3 raised twelve Dependabot alerts and five pull requests
 * (#233 to #237) against versions nobody builds (2026-12-28).
 */

const REPO = resolve(__dirname, "../../..");

/**
 * Tracked files only: the crate's own `.gitignore` names `Cargo.lock`, so a
 * cargo run inside the copy can leave one on disk that never reaches GitHub.
 */
function trackedLockFiles(): string[] {
  return execFileSync("git", ["ls-files", "-z", "--", "apps/desktop/src-tauri/patches"], { cwd: REPO, encoding: "utf8" })
    .split("\0")
    .filter((path) => path === "Cargo.lock" || path.endsWith("/Cargo.lock"));
}

describe("copied crates under src-tauri/patches", () => {
  it("carry no Cargo.lock of their own", () => {
    expect(trackedLockFiles()).toEqual([]);
  });
});
