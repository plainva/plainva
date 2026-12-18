import { describe, expect, it, vi } from "vitest";
import { headerAddresses, runRules, type MailRule } from "@plainva/ui/mail";

/**
 * The phone reads a mail's sender with `headerAddresses` (the socket transport, `net/imap.ts`): for a mail without a
 * From header, or with one of blanks, it gives "" — as the desktop does. A rule on the sender must not act on that
 * "": "the sender does not contain X" is unknown there, not true. Same rule engine as the desktop (`runRules`).
 */
const notBoss: MailRule = {
  id: "r1",
  name: "Not from the boss",
  enabled: true,
  match: "all",
  conditions: [{ field: "from", op: "notContains", value: "boss@" }],
  actions: [{ kind: "moveTo", mailbox: "Later" }],
};

describe("a rule on the sender, on the phone", () => {
  it("a mail without a sender reads as \"\" on the phone", () => {
    expect([headerAddresses(undefined), headerAddresses(""), headerAddresses("   ")]).toEqual(["", "", ""]);
  });

  it("does not act on a mail without one, and still acts on one with a sender", async () => {
    const moveTo = vi.fn(async () => undefined);
    const ops = { markRead: vi.fn(), flag: vi.fn(), moveTo, junk: vi.fn(), trash: vi.fn() };
    const mails = [
      { id: "none", from: headerAddresses(undefined), subject: "Hi" },
      { id: "blank", from: headerAddresses("  "), subject: "Hi" },
      { id: "dana", from: headerAddresses("Dana <d@example.org>"), subject: "Hi" },
    ];
    const result = await runRules([notBoss], mails, ops);
    expect(result.acted).toEqual(["dana"]);
    expect(moveTo.mock.calls).toEqual([["dana", "Later"]]);
  });
});
