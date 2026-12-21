import { describe, expect, it } from "vitest";
import { code } from "@plainva/ui/testing/sourceFacts";

/**
 * Both shells read a folder again as long as its list and keep the place at
 * its row, and both go on below the last row shown (review of the mail fetch
 * follow-up, round 1, N4 `mail-neulesen-scrollstelle`, way C). The desktop's
 * wiring is driven in the browser (`e2e/mailRereadPlace.spec.ts`); the phone
 * has no played server that pages, so the wiring of both is held here as well.
 */

const SHELLS = {
  desktop: "apps/desktop/src/components/mail/MailView.tsx",
  phone: "apps/mobile/src/screens/MailListScreen.tsx",
} as const;

describe.each(Object.entries(SHELLS))("the mail list of the %s", (_, rel) => {
  const facts = code(rel);

  it("reads a folder again as long as its list, and keeps the place at its row", () => {
    expect.hasAssertions();
    expect(facts.calls("listedHere")).toBe(true);
    expect(facts.calls("rereadRows")).toBe(true);
    expect(facts.calls("takeListAnchor")).toBe(true);
    expect(facts.calls("restoreListAnchor")).toBe(true);
  });

  it("asks the server for the length `rereadRows` names", () => {
    expect.hasAssertions();
    const lengths = facts.declarations().filter((d) => d.init.calls("rereadRows")).map((d) => d.name);
    expect(lengths.length).toBeGreaterThan(0);
    const asked = facts.callsOf("listEnvelopes").filter((call) => call.args[4] !== undefined && lengths.includes(call.args[4].getText()));
    expect(asked.length, "no list is read with the length of the list shown").toBeGreaterThan(0);
  });

  it("asks for a next page below the last row shown, and shows a row once", () => {
    expect.hasAssertions();
    // A next page is one asked for from an offset that is not the top.
    const next = facts.callsOf("listEnvelopes").filter((call) => call.args[3] !== undefined && !/^0$/.test(call.args[3].getText()));
    expect(next.length).toBeGreaterThan(0);
    for (const call of next) expect(call.args.length, `${call.where} pages by offset alone`).toBe(6);
    expect(facts.calls("unseenRows")).toBe(true);
  });
});
