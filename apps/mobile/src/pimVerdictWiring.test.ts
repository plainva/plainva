import { describe, expect, it } from "vitest";
import { code } from "@plainva/ui/testing/sourceFacts";

/**
 * Whether an account offers "sign in again" follows the verdict kept with its
 * failure (review B-1), not the stored text, which a cut or a translation can
 * change. The pure functions are tested in packages/ui; what can break here is
 * the wiring: a screen that reads the failure's text and drops its verdict
 * still renders, and no runtime assertion sees it. So it is pinned in the
 * syntax tree, as the PIM refresh wiring is.
 */
const VERDICT_ARG: Record<string, number> = { accountRowState: 2, pimAccountFailure: 3, needsReauthorisation: 1 };

const files = ["apps/mobile/src/screens/PimAccountsScreen.tsx", "apps/mobile/src/screens/PimCalendarScreen.tsx"];

describe("the kept sign-in verdict reaches every account row (B-1)", () => {
  for (const rel of files) {
    it(rel, () => {
      const f = code(rel);
      // The verdict is read from the stored scope state, by its own field.
      expect(f.uses("lastErrorVerdict"), `${rel} reads lastErrorVerdict`).toBe(true);
      let seen = 0;
      for (const [name, at] of Object.entries(VERDICT_ARG)) {
        for (const call of f.callsOf(name)) {
          seen++;
          const arg = call.args[at];
          expect(arg, `${call.where}: ${name} gets the kept verdict`).toBeDefined();
          expect(arg!.getText(call.file), `${call.where}: ${name}'s verdict argument`).toMatch(/[vV]erdict/);
        }
      }
      expect(seen, `${rel} judges at least one account`).toBeGreaterThan(0);
    });
  }
});
