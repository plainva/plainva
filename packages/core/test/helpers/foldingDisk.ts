import { accessSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { LocalVaultAdapter } from "../../src/vault/LocalVaultAdapter.js";

/**
 * A disk that folds names the way macOS (APFS) and Windows (NTFS) do, for
 * tests on any runner: a name is found whatever its case and Unicode
 * composition, and a new file goes into the folder that already holds such a
 * name, kept in the spelling it was first made in. Without it a test meets
 * folded names only where its temporary folder happens to fold (the macOS
 * runner), and judges differently from runner to runner (found by the macOS
 * runner at the parallel-writes oracle, seed 23, sync throughput B).
 *
 * Applied to one adapter: every path it resolves is mapped, segment by
 * segment, to an entry that already exists under the folded name. Named
 * limit: a rename that changes only case or composition renames nothing
 * (both names resolve to the same entry); APFS would change the spelling.
 */
export function foldNamesOnDisk(adapter: LocalVaultAdapter, basePath: string): void {
  const fold = (s: string) => s.normalize("NFC").toLowerCase();
  const base = path.resolve(basePath);
  const inner = adapter as unknown as { resolvePath(vaultPath: string): string };
  const plain = inner.resolvePath.bind(adapter);
  inner.resolvePath = (vaultPath: string) => {
    const absolute = plain(vaultPath);
    const relative = path.relative(base, absolute);
    if (relative === "") return absolute;
    let at = base;
    for (const segment of relative.split(path.sep)) {
      let name = segment;
      try {
        const names = readdirSync(at);
        if (!names.includes(segment)) name = names.find((n) => fold(n) === fold(segment)) ?? segment;
      } catch {
        // The folder is not there yet: the rest is made as named.
      }
      at = path.join(at, name);
    }
    return at;
  };
}

/** Whether the runner's temporary folder folds the case of names itself (macOS, Windows). */
export function tempDiskFoldsNames(): boolean {
  const dir = mkdtempSync(path.join(os.tmpdir(), "plainva-fold-probe-"));
  try {
    mkdirSync(path.join(dir, "Ab"));
    try {
      accessSync(path.join(dir, "aB"));
      return true;
    } catch {
      return false;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
