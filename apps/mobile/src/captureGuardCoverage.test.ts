import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadParser } from "../../../scripts/guards/dayArithmetic.mjs";
import { CAPTURE_DELEGATES, CAPTURE_EXEMPT, captureGuardFindings } from "../../../scripts/guards/captureGuards.mjs";

/**
 * The phone's run of the capture guard (c5 review, round 3, rule 3): every component of both shells that draws a
 * capture or edit field asks before its text goes. The same reading as `apps/desktop/src/dialogGuardCoverage.test.ts`,
 * here so that a change only on the phone runs it in the phone's pre-commit.
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
// The parser the build uses, loaded alone (all of vite would double the guard's memory).
const parseSync = await loadParser(repoRoot);

describe("capture and edit fields of both shells", () => {
  it("ask before their text goes, on the phone too", () => {
    const { found, unguarded } = captureGuardFindings(repoRoot, parseSync as never, { delegates: CAPTURE_DELEGATES, exempt: CAPTURE_EXEMPT });
    expect(found).toEqual(expect.arrayContaining(["apps/mobile/src/components/TodayJournalSection.tsx::TodayJournalSection", "apps/mobile/src/screens/JournalScreen.tsx::JournalScreen", "apps/desktop/src/components/today/TodayView.tsx::TodayView"]));
    expect(unguarded, "a capture or edit field drops typed text without asking").toEqual([]);
    for (const reason of Object.values(CAPTURE_EXEMPT)) {
      const [file, test] = reason.split(" :: ");
      expect(readFileSync(join(repoRoot, file!), "utf8")).toContain(`it("${test}"`);
    }
  });
});
