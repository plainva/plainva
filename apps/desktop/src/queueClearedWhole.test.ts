import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The sync queue keeps more than its rows: what a deletion expects of a row
 * that gave way (`owed_rows`), what lay under a name a file moved onto
 * (`moved_over`), the marks on the sync rows (`owed_delete_id`). A shell that
 * emptied `offline_queue` itself left those to speak for deletions that no
 * longer exist (review B9 of abgleich-eigene-notiz-verloren: the workspace
 * activation on the desktop). Both shells clear the queue through
 * `SyncQueue.clearAll`, never with their own statement.
 */
const ROOTS = [resolve(__dirname), resolve(__dirname, "../../mobile/src")];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !/\.spec\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

describe("the sync queue is cleared whole", () => {
  it("no shell deletes from offline_queue with a statement of its own", () => {
    const found: string[] = [];
    for (const root of ROOTS) {
      for (const file of sources(root)) {
        if (/DELETE\s+FROM\s+offline_queue/i.test(readFileSync(file, "utf8"))) found.push(relative(resolve(__dirname, "../.."), file));
      }
    }
    expect(found, "clear the queue through SyncQueue.clearAll, which takes its marks with it").toEqual([]);
  });
});
