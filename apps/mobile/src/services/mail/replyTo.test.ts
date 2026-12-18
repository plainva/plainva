import { describe, expect, it } from "vitest";
import { buildReplyNoteContent, graphReplyTo, parseAddressList, replyAddress, replyAllRecipients, replyRecipient, replyTarget } from "@plainva/ui/mail";

/**
 * A reply goes where the mail says replies go: its `Reply-To` where that names a readable address, else its `From`,
 * as every common mail program does it. Before, Plainva always replied to `From`: a reply to a mailing list or a
 * ticket system went to the sender's own address. The SAME file stands in the other shell.
 */
const LIST = { from: "Ada <ada@example.org>", to: "list@lists.example, me@example.org", replyTo: "Plainva-Liste <list@lists.example>" };

describe("where a reply goes", () => {
  it("to Reply-To where it names a readable address, in both reply fields", () => {
    expect(replyAddress(replyTarget(LIST))).toBe("list@lists.example");
    expect(replyRecipient(replyTarget(LIST))).toBe("Plainva-Liste <list@lists.example>");
  });

  it("to every readable address of a Reply-To with several, a quoted comma no extra one", () => {
    const message = { from: "ada@example.org", replyTo: '"Support, Plainva" <help@example.org>, ticket@example.org' };
    expect(replyAddress(replyTarget(message))).toBe("help@example.org, ticket@example.org");
    expect(parseAddressList(replyRecipient(replyTarget(message)))).toEqual([{ name: "Support, Plainva", address: "help@example.org" }, { address: "ticket@example.org" }]);
  });

  it("to From where Reply-To is missing, blank, only a name or unreadable: nothing invisible takes a reply away", () => {
    for (const replyTo of [undefined, "", "  ", "Kein Empfänger", "e​@example.org", "Eve <e‮@example.org>", "undisclosed-recipients:;"]) {
      expect(replyAddress(replyTarget({ from: "Ada <ada@example.org>", replyTo })), JSON.stringify(replyTo)).toBe("ada@example.org");
    }
  });

  it("an unreadable entry next to a readable one falls away; the readable one is the target", () => {
    expect(replyAddress(replyTarget({ from: "ada@example.org", replyTo: "e​@example.org, list@lists.example" }))).toBe("list@lists.example");
  });

  it("reply all: Reply-To in place of the sender, the other recipients stay, the own address and doubles stay out", () => {
    expect(replyAllRecipients(LIST, "me@example.org")).toBe("list@lists.example");
    expect(replyAllRecipients({ ...LIST, to: "bob@example.org, ME@example.org" }, "me@example.org")).toBe("list@lists.example, bob@example.org");
    // Without a Reply-To, as before.
    expect(replyAllRecipients({ from: LIST.from, to: "bob@example.org" }, "me@example.org")).toBe("ada@example.org, bob@example.org");
  });

  it("the reply note writes the same recipient", () => {
    const note = buildReplyNoteContent({ subject: "Hi", text: "x", html: null, ...LIST }, "2026-12-18");
    expect(note).toMatch(/^to: Plainva-Liste <list@lists\.example>$/m);
    expect(buildReplyNoteContent({ subject: "Hi", text: "x", html: null, from: "ada@example.org", replyTo: " " }, "2026-12-18")).toMatch(/^to: ada@example\.org$/m);
  });

  it("Graph's replyTo mailboxes become a field that reads back mailbox by mailbox", () => {
    const field = graphReplyTo([{ emailAddress: { name: "Support, Plainva", address: "help@example.org" } }, { emailAddress: { name: "t@example.org", address: "t@example.org" } }, {}]);
    expect(field).toBe('"Support, Plainva" <help@example.org>, t@example.org');
    expect(replyAddress(replyTarget({ from: "ada@example.org", replyTo: field }))).toBe("help@example.org, t@example.org");
  });
});
