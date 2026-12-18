import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addressHeaderValue,
  buildReplyNoteContent,
  envelopeRecipients,
  parseAddressList,
  readableAddress,
  replyAddress,
  replyAllRecipients,
  replyRecipient,
  toRecipients,
} from "@plainva/ui/mail";

/**
 * An address field is read into mailboxes in ONE place (`parseAddressList`) for every path that sends or replies:
 * the phone's SMTP envelope and headers, Graph, the reply fields. The desktop's Rust side reads by the same rules and
 * the same table (`addressListCases.json`, test `reads_an_address_field_as_the_web_view_does` in mail_smtp.rs).
 * Before, every path split the field at each comma and semicolon: a reply to `"Doe, John" <john@…>` went out as
 * `RCPT TO:<"Doe>`, which the server refused. The SAME file stands in the other shell.
 */
const table = JSON.parse(readFileSync(join(__dirname, "../../../../../packages/ui/src/mail/addressListCases.json"), "utf8")) as {
  cases: Array<{ field: string; mailboxes: Array<{ name: string | null; address: string }> }>;
};
const DOE = '"Doe, John" <john@example.org>';

describe("reading an address field", () => {
  it("reads every case of the table both languages share", () => {
    expect(table.cases.length).toBeGreaterThanOrEqual(20);
    for (const { field, mailboxes } of table.cases) {
      expect(parseAddressList(field), JSON.stringify(field)).toEqual(mailboxes.map(({ name, address }) => (name === null ? { address } : { name, address })));
    }
  });

  it("an address a server takes: no blank, no control or format character, none of <>(),;:\"[]\\", () => {
    expect(readableAddress("anna@example.org")).toBe(true);
    for (const c of ["<", ">", "(", ")", ",", ";", ":", '"', "[", "]", "\\", " ", "\t", "\u0001", "\u007f", "‮", "​", "⁦"]) {
      expect(readableAddress(`an${c}na@example.org`), JSON.stringify(c)).toBe(false);
    }
    for (const address of ["@example.org", "anna@", "anna", ""]) expect(readableAddress(address), address).toBe(false);
  });
});

describe("the send paths read the field the same way", () => {
  it("SMTP: a comma in a quoted name is no second recipient, and To, Cc and Bcc all count", () => {
    expect(envelopeRecipients({ to: `${DOE}, b@example.org`, cc: '"Roe; Jane" <jane@example.org>', bcc: "Team: c@example.org;" })).toEqual([
      "john@example.org",
      "b@example.org",
      "jane@example.org",
      "c@example.org",
    ]);
  });

  it("SMTP and Graph: a name that holds an address never decides where the mail goes", () => {
    const field = '"Mallory <m@evil.example>" <real@example.org>';
    expect(envelopeRecipients({ to: field })).toEqual(["real@example.org"]);
    expect(toRecipients(field)).toEqual([{ emailAddress: { address: "real@example.org" } }]);
  });

  it("Graph: each mailbox once, by its address", () => {
    expect(toRecipients(`${DOE}, Max <max@c.de>; x@y.de`)).toEqual([
      { emailAddress: { address: "john@example.org" } },
      { emailAddress: { address: "max@c.de" } },
      { emailAddress: { address: "x@y.de" } },
    ]);
  });

  it("the phone's headers: a name quoted where it must be, outside ASCII encoded (RFC 2047), a bare address as it is", () => {
    expect(addressHeaderValue(`${DOE}, b@example.org`)).toBe('"Doe, John" <john@example.org>, b@example.org');
    expect(addressHeaderValue("Dr. Who <who@example.org>")).toBe('"Dr. Who" <who@example.org>');
    expect(addressHeaderValue("Ben Beispiel <ben@example.org>")).toBe("Ben Beispiel <ben@example.org>");
    const encoded = addressHeaderValue("Jörg Müller <joerg@example.org>");
    expect(encoded).toMatch(/^=\?utf-8\?B\?[A-Za-z0-9+/=]+\?= <joerg@example\.org>$/);
    expect(/^[\x20-\x7e]*$/.test(encoded)).toBe(true);
    expect(addressHeaderValue("you@example.com")).toBe("you@example.com");
  });
});

describe("the reply fields", () => {
  it("a sender with a comma in the name: the phone's field keeps it quoted, and it reads back as one mailbox", () => {
    expect(replyRecipient(DOE)).toBe(DOE);
    expect(parseAddressList(replyRecipient(DOE))).toEqual([{ name: "Doe, John", address: "john@example.org" }]);
    expect(envelopeRecipients({ to: replyRecipient(DOE) })).toEqual(["john@example.org"]);
    expect(replyAddress(DOE)).toBe("john@example.org");
  });

  it("a name with a format or control character gives the address alone; such an address gives nothing", () => {
    for (const name of ["Ev‮il", "Zero​Width", "B\u0001en"]) expect(replyRecipient(`${name} <e@example.org>`), JSON.stringify(name)).toBe("e@example.org");
    for (const address of ["e​@example.org", "e‮@example.org"]) {
      expect(replyRecipient(`Eve <${address}>`)).toBe("");
      expect(replyAddress(address)).toBe("");
    }
  });

  it("a name that holds an address: the reply goes to the address after it (the last <…>)", () => {
    for (const field of ['"Mallory <m@evil.example>" <real@example.org>', "Mallory <m@evil.example> <real@example.org>"]) {
      expect(replyAddress(field), field).toBe("real@example.org");
      expect(replyRecipient(field), field).toBe('"Mallory <m@evil.example>" <real@example.org>');
    }
  });

  it("a sender of two mailboxes or a group with members: both readable ones, as main carried them", () => {
    expect(replyRecipient("a@x.org, b@y.org")).toBe("a@x.org, b@y.org");
    expect(replyAddress("a@x.org, b@y.org")).toBe("a@x.org, b@y.org");
    expect(replyRecipient("Team: Anna <a@x.org>, b@y.org;")).toBe("Anna <a@x.org>, b@y.org");
    expect(replyRecipient("a@x.org, Kein Empfänger")).toBe("a@x.org");
  });

  it("reply all: a quoted comma is no extra entry, and the own address and doubles stay out", () => {
    expect(replyAllRecipients({ from: DOE, to: '"Roe, Jane" <jane@example.org>, me@example.org, JOHN@example.org' }, "me@example.org")).toBe(
      "john@example.org, jane@example.org",
    );
  });

  it("the reply note's recipient is what the phone's reply field shows", () => {
    const note = buildReplyNoteContent({ subject: "Hi", from: DOE, text: "x", html: null }, "2026-12-18");
    const line = note.split("\n").find((l) => l.startsWith("to: "));
    expect(line).toBeDefined();
    expect(line).toContain("john@example.org");
    expect(line).toContain("Doe, John");
    expect(buildReplyNoteContent({ subject: "Hi", from: "Ev‮il <e@example.org>", text: "x", html: null }, "2026-12-18")).toMatch(/^to: e@example\.org$/m);
    expect(buildReplyNoteContent({ subject: "Hi", from: "undisclosed-recipients:;", text: "x", html: null }, "2026-12-18")).toMatch(/^to: null$/m);
  });
});
