import { describe, expect, it } from "vitest";
import { buildReplyNoteContent, replyAddress, replyAllRecipients, replyRecipient, senderMailboxes } from "@plainva/ui/mail";

/** A message stored before it carried its mailboxes: the shown text alone, read the safe way. */
const sender = (from: string) => senderMailboxes({ from });

/**
 * A reply goes only to an address a server takes. Both shells show an address header the parser cannot read as
 * written (`undisclosed-recipients:;`, `Dana <d\u0001@example.org>`), and the reply buttons took that text into the
 * recipient field; now the field stays empty for it, the same rule (`replyAddress`) in both shells. The SAME cases
 * stand in the other shell's copy of this file.
 */
const CASES: ReadonlyArray<readonly [string, string]> = [
  ["Anna Beispiel <anna@example.org>", "anna@example.org"],
  ["anna@example.org", "anna@example.org"],
  ["Team: anna@example.org", "anna@example.org"],
  ["undisclosed-recipients:;", ""],
  ["Kein Empfänger", ""],
  ["Dana <d\u0001@example.org>", ""],
  ["d\u007f@example.org", ""],
  ["a b@example.org", ""],
  ["@example.org", ""],
  ["anna@", ""],
  ["", ""],
];

describe("the address a reply goes to", () => {
  for (const [entry, address] of CASES) {
    it(JSON.stringify(entry), () => {
      expect(replyAddress(sender(entry))).toBe(address);
    });
  }

  it("the phone's reply field keeps the sender's name as main did, only where its address is readable", () => {
    expect(replyRecipient(sender("Ben Beispiel <ben@example.org>"))).toBe("Ben Beispiel <ben@example.org>");
    expect(replyRecipient(sender("  ben@example.org "))).toBe("ben@example.org");
    expect(replyRecipient(sender("Team: ben@example.org"))).toBe("ben@example.org");
    expect(replyRecipient(sender("B\u0001en <ben@example.org>"))).toBe("ben@example.org");
    for (const entry of ["undisclosed-recipients:;", "Kein Empfänger", "Dana <d\u0001@example.org>", ""]) expect(replyRecipient(sender(entry))).toBe("");
  });

  it("reply all leaves out every entry without a readable address", () => {
    expect(replyAllRecipients({ from: "undisclosed-recipients:;", to: "undisclosed-recipients:;" }, "me@example.org")).toBe("");
    expect(replyAllRecipients({ from: "Dana <d\u0001@example.org>", to: "me@example.org, Max <max@example.org>" }, "me@example.org")).toBe("max@example.org");
  });

  it("a reply note to a sender without a readable address has no recipient", () => {
    const message = { subject: "Hi", from: "undisclosed-recipients:;", text: "x", html: null };
    expect(buildReplyNoteContent(message, "2026-12-18")).toMatch(/^to: null$/m);
    expect(buildReplyNoteContent({ ...message, from: "Anna <anna@example.org>" }, "2026-12-18")).toMatch(/^to: .*anna@example\.org/m);
  });
});
