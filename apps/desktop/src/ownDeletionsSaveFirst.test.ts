import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every deletion this window makes of its own saves what is open with unsaved
 * text first (issue #209, maintainer 2026-12-21: "save first"). There is no
 * one door all of them pass on the desktop — `deleteWithNet` is shared with
 * the phone and also serves the assistant's deletions through the chain — so
 * each place that deletes is named here: either it saves first
 * (`saveBeforeDeleting`, as many times as it deletes), or why it need not.
 * A new place that deletes, or another deletion in a named one, turns this red.
 */
const SAVES = "saves first";
const PLACES: Record<string, { deletes: number; why: string }> = {
  "components/FileTree.tsx": { deletes: 2, why: SAVES },
  "services/cascadeDelete.ts": { deletes: 1, why: SAVES },
  "components/tasks/TaskDuplicatesNotice.tsx": { deletes: 1, why: SAVES },
  "components/ai/useDesktopAi.ts": { deletes: 1, why: "undoing a note the assistant made: undoDirectChange (core ai/writes/direct.ts) answers \"changed\" and deletes nothing while an editor holds unsaved text of it" },
  "components/CascadeDeleteHost.tsx": { deletes: 1, why: "the folder the cascade left empty: no note is in it any more, the cascade saved and deleted them first" },
  "services/pinboardDrafts.ts": { deletes: 2, why: "a pinboard draft the New entry window gives up or the opening sweep finds: no editor holds it" },
  "services/ownerBus.ts": { deletes: 1, why: "carries out a client window's deletion, which saved first in that window" },
  "contexts/VaultContext.tsx": { deletes: 1, why: "a note whose task was deleted on another device: through the chain, an open editor keeps its text and says the note is deleted" },
  "ai/writeGateHarness.ts": { deletes: 2, why: "a node harness for the assistant's write gate, not part of the app" },
};

const SRC = join(__dirname);
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

describe("own deletions save first", () => {
  it("names every place in the desktop that deletes, and each one saves first or says why not", () => {
    expect.hasAssertions();
    const found: Record<string, number> = {};
    for (const file of sources(SRC)) {
      const text = readFileSync(file, "utf8");
      const deletes = count(text, /\bdeleteWithNet\(/g) + count(text, /\.deleteItem\(/g);
      if (deletes > 0) found[relative(SRC, file).split("\\").join("/")] = deletes;
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(PLACES).map(([file, place]) => [file, place.deletes])));
    for (const [file, place] of Object.entries(PLACES)) {
      if (place.why !== SAVES) continue;
      const text = readFileSync(join(SRC, file), "utf8");
      expect(count(text, /await saveBeforeDeleting\(/g), file).toBeGreaterThanOrEqual(place.deletes);
    }
  });
});
