// @vitest-environment node
import { describe, expect, it } from "vitest";
import { MEMBERSHIP_NOTES, withMembershipVault } from "../../../../packages/core/test/helpers/baseMembershipVault";
import { resolveGoverningBaseOf } from "./baseOps";
import type { MobileVault } from "./vaultService";

/**
 * The phone's third caller of `baseMembership` (R16 pin, beside the desktop's
 * `baseMembership.pin.test.ts`): the database whose columns govern a note's
 * properties — the first `.base` of the vault that holds the note, as the
 * note's database bar reads membership. Answered on `main` before display and
 * deletion got a lookup each.
 */

describe("the database that governs a note on the phone (R16 pin)", () => {
  it("is the first database that holds the note, as on main", async () => {
    expect.hasAssertions();
    await withMembershipVault(async (query, vault) => {
      const v = { queryService: query, files: vault } as unknown as MobileVault;
      const got: Record<string, string | null> = {};
      for (const path of MEMBERSHIP_NOTES) got[path] = (await resolveGoverningBaseOf(v, path))?.basePath ?? null;
      expect(got).toEqual({
        "A/Pakete.md": "A/Pakete.base",
        "Archiv/Projekte/Alpha.md": "DB/Eigenschaft.base",
        "B/Pakete.md": "B/Pakete.base",
        "Inbox/Gamma.md": "B/Pakete.base",
        "Kontakte/Kim.md": "DB/Ansicht.base",
        "Projekte/Alpha.md": "DB/Eigenschaft.base",
        "Projekte/Beta.md": "DB/Eigenschaft.base",
      });
    });
  });
});
