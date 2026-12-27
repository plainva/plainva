import { describe, expect, it } from "vitest";
import { vanishedGoneKey } from "@plainva/ui";

/** The card of a note gone with unsaved text says "deleted" unless nothing of Plainva can have done it (issue #209, "Fassung B"). */
describe("vanishedGoneKey", () => {
  it("says deleted where the chain told the editor, sync or not", () => {
    expect.hasAssertions();
    expect(vanishedGoneKey(true, false)).toBe("editor.vanishedDeleted");
    expect(vanishedGoneKey(true, true)).toBe("editor.vanishedDeleted");
  });
  it("says deleted where a sync outside the chain may have done it", () => {
    expect.hasAssertions();
    expect(vanishedGoneKey(false, true)).toBe("editor.vanishedDeleted");
  });
  it("says removed outside Plainva only where nothing of Plainva can have done it", () => {
    expect.hasAssertions();
    expect(vanishedGoneKey(false, false)).toBe("editor.vanishedGone");
  });
});
