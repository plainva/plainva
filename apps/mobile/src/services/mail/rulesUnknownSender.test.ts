import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { headerAddresses, matchesCondition, runRules, type MailRule } from "@plainva/ui/mail";

/**
 * The phone reads a mail's sender with `headerAddresses` (the socket transport, `net/imap.ts`): for a mail without a
 * From header, or with one of blanks, it gives "" — as the desktop does. A rule on the sender reads that "" as the
 * desktop and the provider do ("does not contain X" holds; Sieve's `not address` and Outlook's exception act too),
 * and never reads the translated "Unknown sender" the screen shows instead. Same rule engine as the desktop.
 */
const rule = (op: "notContains" | "contains", value: string): MailRule => ({
  id: "r1",
  name: "A rule on the sender",
  enabled: true,
  match: "all",
  conditions: [{ field: "from", op, value }],
  actions: [{ kind: "moveTo", mailbox: "Later" }],
});
const ops = () => ({ markRead: vi.fn(), flag: vi.fn(), moveTo: vi.fn(async () => undefined), junk: vi.fn(), trash: vi.fn() });
const mails = [
  { id: "none", from: headerAddresses(undefined), subject: "Hi" },
  { id: "blank", from: headerAddresses("  "), subject: "Hi" },
  { id: "boss", from: headerAddresses("Boss <boss@example.org>"), subject: "Hi" },
  { id: "dana", from: headerAddresses("Dana <d@example.org>"), subject: "Hi" },
];

describe("a rule on the sender, on the phone", () => {
  it("a mail without a sender reads as \"\" on the phone", () => {
    expect([headerAddresses(undefined), headerAddresses(""), headerAddresses("   ")]).toEqual(["", "", ""]);
  });

  it("\"does not contain\" acts on a mail without a sender, as on the desktop and at the provider", async () => {
    const result = await runRules([rule("notContains", "boss@")], mails, ops());
    expect(result.acted).toEqual(["none", "blank", "dana"]);
  });

  it("a blank Cc is a real \"none\": \"Cc does not contain X\" holds, as on main", () => {
    expect(matchesCondition({ field: "cc", op: "notContains", value: "boss@" }, { cc: "" })).toBe(true);
  });

  it("never compares the \"Unknown sender\" placeholder", async () => {
    const dir = join(__dirname, "../../../../../packages/ui/src/locales");
    const words = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => (JSON.parse(readFileSync(join(dir, f), "utf8")) as { mail: { unknownSender: string } }).mail.unknownSender);
    expect(words).toContain("Unbekannter Absender");
    for (const value of [...words, "unknown", "Unbekannt"]) {
      expect((await runRules([rule("contains", value)], mails, ops())).acted, value).toEqual([]);
    }
  });
});
