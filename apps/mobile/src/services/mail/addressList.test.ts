import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addressHeaderValue,
  buildMimeMessage,
  buildReplyNoteContent,
  envelopeRecipients,
  fieldMailboxes,
  graphMailboxes,
  headerMailboxes,
  parseAddressList,
  parseHeaders,
  readableAddress,
  replyAddress,
  replyAllRecipients,
  uncertainFields,
  replyRecipient,
  senderMailboxes,
  shownTextMailboxes,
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

  it("reads a corpus of 1500 random fields as the desktop's Rust reader does (addressListFuzz.json)", () => {
    // Seeded random fields of special characters, Unicode blanks, encoded words with a raw comma or `<`, quoted
    // pairs, comments, groups and domain literals; `reads_a_corpus_of_random_fields_as_the_web_view_does` in
    // mail_smtp.rs holds the Rust side to the same file. A change to the reading rewrites the file and both read it.
    const fuzz = JSON.parse(readFileSync(join(__dirname, "../../../../../packages/ui/src/mail/addressListFuzz.json"), "utf8")) as typeof table;
    expect(fuzz.cases.length).toBe(1500);
    for (const { field, mailboxes } of fuzz.cases) {
      expect(parseAddressList(field), JSON.stringify(field)).toEqual(mailboxes.map(({ name, address }) => (name === null ? { address } : { name, address })));
    }
  });

  it("an address a server takes: no blank, no control or format character, none of <>(),;:\"[]\\", () => {
    expect(readableAddress("anna@example.org")).toBe(true);
    for (const c of ["<", ">", "(", ")", ",", ";", ":", '"', "[", "]", "\\", " ", "\t", "\u0001", "\u007f", "‮", "​", "⁦"]) {
      expect(readableAddress(`an${c}na@example.org`), JSON.stringify(c)).toBe(false);
    }
    for (const address of ["@example.org", "anna@", "anna", ""]) expect(readableAddress(address), address).toBe(false);
    // An encoded word is no address (review mail-antwort-nachzug-2, F4); a bare `=` or `?` in one stays readable.
    for (const address of ["bob@=?utf-8?B?eC5vcmc=?=", "=?utf-8?q?bob?=@x.org"]) expect(readableAddress(address), address).toBe(false);
    expect(readableAddress("a=b?c@x.org")).toBe(true);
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

  it("writes a long name outside ASCII as encoded words of at most 75 characters, no character split (F4 of the first round)", () => {
    const name = "Ärztekammer Nordrhein-Westfalen Geschäftsstelle Düsseldorf Öffentlichkeitsarbeit 👩‍⚕️";
    const value = addressHeaderValue(`${name} <info@example.org>`);
    const words = value.match(/=\?utf-8\?B\?[^?]*\?=/g) ?? [];
    expect(words.length).toBeGreaterThan(1);
    for (const word of words) expect(word.length).toBeLessThanOrEqual(75);
    expect(value.endsWith(" <info@example.org>")).toBe(true);
    const decoded = words.map((word) => Buffer.from(word.slice(10, -2), "base64").toString("utf8"));
    expect(decoded.join("")).toBe(name);
    for (const part of decoded) expect(part).not.toContain("\uFFFD");
    expect(value.split("\r\n").slice(1).every((line) => line.startsWith(" "))).toBe(true);
  });

  it("keeps every header line with an encoded word within 76 characters, its field name counted (mail-antwort-nachzug-3, F2)", () => {
    const long = "Ärztekammer Nordrhein-Westfalen Geschäftsstelle Düsseldorf Öffentlichkeitsarbeit 👩‍⚕️";
    const mime = buildMimeMessage({
      from: `${long} <info@example.org>`,
      to: `a.very.long.recipient.address@subdomain.example.org, ${long} <someone.with.a.long.address@example.org>, Jörg <j@x.org>`,
      cc: `Ünal <u@x.org>`,
      subject: `Betreff: ${long} ${long}`,
      text: "x",
      date: new Date(0),
    });
    const head = mime.slice(0, mime.indexOf("\r\n\r\n"));
    const lines = head.split("\r\n");
    const encoded = lines.filter((line) => line.includes("=?utf-8?B?"));
    expect(encoded.length).toBeGreaterThan(6);
    for (const line of encoded) expect(line.length, line).toBeLessThanOrEqual(76);
    for (const line of lines) expect(/^[ \t]|^[A-Za-z-]+: /.test(line), line).toBe(true);
    // The words still read back: the subject decodes to what was written.
    const subject = head.slice(head.indexOf("Subject: ") + 9).split(/\r\n(?! )/)[0]!;
    const words = subject.match(/=\?utf-8\?B\?[^?]*\?=/g) ?? [];
    expect(words.map((word) => Buffer.from(word.slice(10, -2), "base64").toString("utf8")).join("")).toBe(`Betreff: ${long} ${long}`);
  });

  it("folds an address field before the next piece where a line with an encoded word would pass 76 (mail-antwort-nachzug-3-2, F2')", () => {
    // Two encoded names behind ASCII mailboxes: the comma and the following mailbox no longer hang on the word's line.
    const field = "Plain Name <plain.name@example.org>, Jörg Müller-Lüdenscheidt <joerg.mueller@example.org>, Ünal Öztürk <uenal.oeztuerk@example.org>, b@y.org";
    const value = addressHeaderValue(field, "To: ".length);
    const lines = `To: ${value}`.split("\r\n");
    expect(lines.filter((line) => line.includes("=?utf-8?B?")).length).toBeGreaterThanOrEqual(2);
    for (const line of lines) if (line.includes("=?utf-8?B?")) expect(line.length, line).toBeLessThanOrEqual(76);
    expect(lines.slice(1).every((line) => line.startsWith(" "))).toBe(true);
    expect(headerMailboxes(value.replace(/\r\n /g, " "))).toEqual(parseAddressList(field));
    // ` <addr>` behind an encoded name that fills its line goes on a line of its own.
    const full = addressHeaderValue("Jörg Müller <a.rather.long.address.for.this.test@subdomain.example.org>", "From: ".length);
    expect(full).toMatch(/^=\?utf-8\?B\?[^?]*\?=\r\n <a\.rather\.long\.address\.for\.this\.test@subdomain\.example\.org>$/);
    // Over many fields of one to four mailboxes: each line with an encoded word within 76, every mailbox read back.
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const names = ["", "Ada", "Jörg Müller", "Dr. Who", "Ärztekammer Nordrhein-Westfalen Geschäftsstelle", "Plain Name nn", "Ünal", "👩‍⚕️ Ärztin"];
    for (let round = 0; round < 2000; round += 1) {
      const count = 1 + next(4);
      const mailboxes = Array.from({ length: count }, (_, i) => ({ name: names[next(names.length)]!, address: `p${i}${"q".repeat(next(30))}@x${i}.example` }));
      const typed = mailboxes.map(({ name, address }) => (name ? `"${name}" <${address}>` : address)).join(", ");
      const written = addressHeaderValue(typed, "Cc: ".length);
      for (const line of `Cc: ${written}`.split("\r\n")) if (line.includes("=?utf-8?B?")) expect(line.length, line).toBeLessThanOrEqual(76);
      expect(headerMailboxes(written.replace(/\r\n /g, " ")).map((m) => m.address)).toEqual(mailboxes.map((m) => m.address));
    }
  });
});

/** A sender as a message carries it now: the shown text, and the mailboxes read from the header. */
const read = (from: string, raw: string) => ({ from, fromList: headerMailboxes(raw) });
/** A message stored before it carried its mailboxes: the shown text alone. */
const stored = (from: string) => ({ from });

describe("the mailboxes a reply reads, on every way a message is read", () => {
  it("IMAP: the header is read into mailboxes before a word is decoded, so a name never becomes a mailbox", () => {
    expect(headerMailboxes('"evil@attacker.example, Bob" <bob@x.org>')).toEqual([{ name: "evil@attacker.example, Bob", address: "bob@x.org" }]);
    expect(headerMailboxes("=?utf-8?Q?evil=40attacker.example=2C_Bob?= <bob@x.org>")).toEqual([{ name: "evil@attacker.example, Bob", address: "bob@x.org" }]);
    expect(headerMailboxes(`=?utf-8?B?${Buffer.from("Doe, John").toString("base64")}?= <john@example.org>`)).toEqual([{ name: "Doe, John", address: "john@example.org" }]);
    expect(headerMailboxes("undisclosed-recipients:;")).toEqual([]);
    expect(headerMailboxes("a@x.org, Max <max@c.de>")).toEqual([{ address: "a@x.org" }, { name: "Max", address: "max@c.de" }]);
    expect(headerMailboxes(undefined)).toEqual([]);
  });

  it("a field written twice gives no mailbox: the readers differ in which line they take", () => {
    const block = 'From: "First" <first@x.example>\r\nTo: a@x.org,\r\n b@y.org\r\nfrom: second@y.example\r\nSubject: Hi\r\n';
    const headers = parseHeaders(block);
    const repeated = uncertainFields(block);
    expect([...repeated]).toEqual(["from"]);
    expect(fieldMailboxes(headers, repeated, "from")).toEqual([]);
    expect(fieldMailboxes(headers, repeated, "to")).toEqual([{ address: "a@x.org" }, { address: "b@y.org" }]);
    expect(fieldMailboxes(headers, repeated, "reply-to")).toBeUndefined();
  });

  it("Graph: its own fields, a name that repeats the address is none, one without an address left out", () => {
    expect(
      graphMailboxes([
        { emailAddress: { name: "evil@attacker.example, Bob", address: "bob@x.org" } },
        { emailAddress: { name: "max@c.de", address: "max@c.de" } },
        { emailAddress: { name: "Nobody" } },
        undefined,
      ]),
    ).toEqual([{ name: "evil@attacker.example, Bob", address: "bob@x.org" }, { address: "max@c.de" }]);
  });

  it("the text a shell shows (its name unquoted) is never read as an address field (review H1)", () => {
    // What the desktop (`address_reading`), Graph (`addressLabel`) and the phone after decoding an encoded word show.
    const shown = "evil@attacker.example, Bob <bob@x.org>";
    const message = read(shown, '"evil@attacker.example, Bob" <bob@x.org>');
    expect(replyAddress(senderMailboxes(message))).toBe("bob@x.org");
    expect(replyRecipient(senderMailboxes(message))).toBe('"evil@attacker.example, Bob" <bob@x.org>');
    expect(replyAllRecipients({ ...message, to: "Bob, evil@attacker.example <me@example.org>", toList: [{ name: "Bob, evil@attacker.example", address: "me@example.org" }] }, "me@example.org")).toBe("bob@x.org");
    // Stored before: the safe reading, the same answer.
    expect(replyAddress(senderMailboxes(stored(shown)))).toBe("bob@x.org");
    expect(replyAllRecipients({ from: shown, to: "Bob, evil@attacker.example <me@example.org>, Max <max@c.de>" }, "me@example.org")).toBe("bob@x.org, max@c.de");
  });

  it("a stored text: only what stands in <…> counts where anything does, a bare text alone counts as written", () => {
    expect(shownTextMailboxes("evil@attacker.example; Bob <bob@x.org>")).toEqual([{ name: "Bob", address: "bob@x.org" }]);
    expect(shownTextMailboxes("Mallory <m@evil.example> <real@example.org>")).toEqual([{ name: "Mallory <m@evil.example>", address: "real@example.org" }]);
    expect(shownTextMailboxes("Re: evil@attacker.example; <me@example.org>")).toEqual([{ address: "me@example.org" }]);
    expect(shownTextMailboxes("a@x.org, b@y.org")).toEqual([{ address: "a@x.org" }, { address: "b@y.org" }]);
    // A bare mailbox beside a named one is missed: fewer, never more.
    expect(shownTextMailboxes("a@x.org, Anna <anna@x.org>, Max <max@c.de>")).toEqual([{ name: "Anna", address: "anna@x.org" }, { name: "Max", address: "max@c.de" }]);
    expect(shownTextMailboxes("")).toEqual([]);
  });
});

describe("the reply fields", () => {
  it("a sender with a comma in the name keeps it whole and quoted, and it reads back as one mailbox (review F1)", () => {
    for (const message of [read("Doe, John <john@example.org>", DOE), stored("Doe, John <john@example.org>"), stored(DOE)]) {
      expect(replyRecipient(senderMailboxes(message)), message.from).toBe(DOE);
      expect(replyAddress(senderMailboxes(message)), message.from).toBe("john@example.org");
    }
    expect(parseAddressList(replyRecipient(senderMailboxes(stored(DOE))))).toEqual([{ name: "Doe, John", address: "john@example.org" }]);
    expect(envelopeRecipients({ to: replyRecipient(senderMailboxes(stored(DOE))) })).toEqual(["john@example.org"]);
  });

  it("a name with a format or control character gives the address alone; such an address gives nothing", () => {
    for (const name of ["Ev‮il", "Zero​Width", "B\u0001en"]) {
      expect(replyRecipient(senderMailboxes(stored(`${name} <e@example.org>`))), JSON.stringify(name)).toBe("e@example.org");
      expect(replyRecipient(senderMailboxes({ from: "", fromList: [{ name, address: "e@example.org" }] })), JSON.stringify(name)).toBe("e@example.org");
    }
    for (const address of ["e​@example.org", "e‮@example.org"]) {
      expect(replyRecipient(senderMailboxes(stored(`Eve <${address}>`)))).toBe("");
      expect(replyAddress(senderMailboxes({ from: address, fromList: [{ address }] }))).toBe("");
    }
  });

  it("a name that holds an address: the reply goes to the address after it (the last <…>)", () => {
    for (const message of [read("Mallory <m@evil.example> <real@example.org>", '"Mallory <m@evil.example>" <real@example.org>'), stored("Mallory <m@evil.example> <real@example.org>"), stored('"Mallory <m@evil.example>" <real@example.org>')]) {
      expect(replyAddress(senderMailboxes(message)), message.from).toBe("real@example.org");
      expect(replyRecipient(senderMailboxes(message)), message.from).toBe('"Mallory <m@evil.example>" <real@example.org>');
    }
  });

  it("a sender of two mailboxes or a group with members: both readable ones, as main carried them", () => {
    expect(replyRecipient(senderMailboxes(read("a@x.org, b@y.org", "a@x.org, b@y.org")))).toBe("a@x.org, b@y.org");
    expect(replyAddress(senderMailboxes(read("a@x.org, b@y.org", "a@x.org, b@y.org")))).toBe("a@x.org, b@y.org");
    expect(replyRecipient(senderMailboxes(read("Team: Anna <a@x.org>, b@y.org;", "Team: Anna <a@x.org>, b@y.org;")))).toBe("Anna <a@x.org>, b@y.org");
    expect(replyRecipient(senderMailboxes(read("a@x.org, Kein Empfänger", "a@x.org, Kein Empfänger")))).toBe("a@x.org");
  });

  it("a sender stored before its mailboxes: at most one address, the last <…> of the whole text", () => {
    expect(replyAddress(senderMailboxes(stored("Mallory <m@evil.example>, Bob <bob@x.org>")))).toBe("bob@x.org");
    expect(replyRecipient(senderMailboxes(stored("Mallory <m@evil.example>, Bob <bob@x.org>")))).toBe('"Mallory <m@evil.example>, Bob" <bob@x.org>');
    expect(replyAddress(senderMailboxes(stored("evil@attacker.example, Bob <bob@x.org>")))).toBe("bob@x.org");
    expect(replyAddress(senderMailboxes(stored("Mallory <m@evil.example> <\"quoted local\"@x.org>")))).toBe("");
    expect(replyAddress(senderMailboxes(stored("anna@example.org")))).toBe("anna@example.org");
    // Several bare entries could be a name with a comma: none, visibly.
    expect(replyAddress(senderMailboxes(stored("a@x.org, b@y.org")))).toBe("");
    expect(replyAddress(senderMailboxes(stored("evil@attacker.example, Bob")))).toBe("");
  });

  it("reply all: a quoted comma is no extra entry, and the own address and doubles stay out", () => {
    const to = '"Roe, Jane" <jane@example.org>, me@example.org, JOHN@example.org';
    expect(replyAllRecipients({ ...read("Doe, John <john@example.org>", DOE), to: "Roe, Jane <jane@example.org>, me@example.org, JOHN@example.org", toList: headerMailboxes(to) }, "me@example.org")).toBe(
      "john@example.org, jane@example.org",
    );
  });

  it("the reply note's recipient is what the phone's reply field shows", () => {
    const note = buildReplyNoteContent({ subject: "Hi", ...read("Doe, John <john@example.org>", DOE), text: "x", html: null }, "2026-12-18");
    const line = note.split("\n").find((l) => l.startsWith("to: "));
    expect(line).toBeDefined();
    expect(line).toContain("john@example.org");
    expect(line).toContain("Doe, John");
    const evil = read("evil@attacker.example, Bob <bob@x.org>", '"evil@attacker.example, Bob" <bob@x.org>');
    expect(envelopeRecipients({ to: replyRecipient(senderMailboxes(evil)) })).toEqual(["bob@x.org"]);
    expect(buildReplyNoteContent({ subject: "Hi", ...evil, text: "x", html: null }, "2026-12-18")).toContain("bob@x.org");
    expect(buildReplyNoteContent({ subject: "Hi", from: "Ev‮il <e@example.org>", text: "x", html: null }, "2026-12-18")).toMatch(/^to: e@example\.org$/m);
    expect(buildReplyNoteContent({ subject: "Hi", from: "undisclosed-recipients:;", text: "x", html: null }, "2026-12-18")).toMatch(/^to: null$/m);
  });
});

describe("the follow-up of the second review round (mail-antwort-nachzug-3-2)", () => {
  it("reads a folded address field whose lines end in CR CR LF, a CR elsewhere still reads as no mailbox (F10)", () => {
    const to = (head: string) => headerMailboxes(parseHeaders(head).get("to")).map((mailbox) => mailbox.address);
    expect(to("To: a@x.org,\r\r\n b@y.org\r\r\nSubject: s")).toEqual(["a@x.org", "b@y.org"]);
    expect(to("To: Bob <bob@y.org>,\r\r\n\tCarl <carl@z.org>")).toEqual(["bob@y.org", "carl@z.org"]);
    expect(to("To: a@x.org, b@y.org\rSubject: s")).toEqual([]);
    expect(parseHeaders("Subject: one\r\r\nTo: a@x.org").get("subject")).toBe("one");
    expect(uncertainFields("To: a@x.org\r\r\nTo: b@y.org")).toEqual(new Set(["to"]));
  });

  it("a stored text rescues no address a sender wrote into the head behind a quote (F12)", () => {
    // The phone's stored form of `From: "Bob <bob@x.org>" " <evil@x.example>`: a fresh head gives no address either.
    expect(senderMailboxes({ from: '"Bob <bob@x.org>" " <evil@x.example>' })).toEqual([]);
    expect(shownTextMailboxes('"Bob <bob@x.org>" " <evil@x.example>').map((mailbox) => mailbox.address)).not.toContain("evil@x.example");
    // A To list with a mailbox before `" <evil@…>` gives the mailbox alone, as a fresh head does.
    expect(shownTextMailboxes('Bob <bob@x.org>, " <evil@x.example>')).toEqual([{ name: "Bob", address: "bob@x.org" }]);
    expect(senderMailboxes({ from: 'Bob <bob@x.org>, " <evil@x.example>' })).toEqual([{ name: "Bob", address: "bob@x.org" }]);
    // What the desktop stored stays rescued, in a list and as a sender, its name as written.
    expect(shownTextMailboxes('Ada <a@x.org>, Bob " <bob@x.org>')).toEqual([{ name: "Ada", address: "a@x.org" }, { name: 'Bob "', address: "bob@x.org" }]);
    expect(shownTextMailboxes('Bob " <bob@x.org>')).toEqual([{ name: 'Bob "', address: "bob@x.org" }]);
    expect(senderMailboxes({ from: "Bob ( <bob@x.org>" })).toEqual([{ name: "Bob (", address: "bob@x.org" }]);
    // A head never reads so (the rescue is for a stored text alone).
    expect(parseAddressList('Bob " <bob@x.org>').map((mailbox) => mailbox.address)).not.toContain("bob@x.org");
  });

  it("each condition of the rescue and of a broken entry holds (F13)", () => {
    // A colon after `@`, `<` or `>` anywhere in a stored sender breaks the whole text: no sender from it.
    expect(senderMailboxes({ from: "b@x.org<e@v.org>,>:@ (" })).toEqual([]);
    // No rescue where more than the one `>` follows the `<`, or where no blank stands before it.
    for (const text of ["Bob ( <e@v.org>:>", "Bob (;<e@v.org>", 'Bob ";<e@v.org>']) {
      expect(senderMailboxes({ from: text }), text).toEqual([]);
      expect(shownTextMailboxes(text).map((mailbox) => mailbox.address), text).not.toContain("e@v.org");
    }
    // A name of the opener alone is rescued where it is the whole text, never behind another mailbox.
    expect(senderMailboxes({ from: "( <e@v.org>" })).toEqual([{ name: "(", address: "e@v.org" }]);
    expect(shownTextMailboxes("Ada <a@x.org>, ( <e@v.org>")).toEqual([{ name: "Ada", address: "a@x.org" }]);
  });
});

describe("the follow-up of the first review round of follow-up 4 (mail-antwort-nachzug-4-1)", () => {
  it("counts the comma in the length of a line with an encoded word (T-F2a)", () => {
    // For some address length the line with the encoded name would end at 76 with `>`: the comma behind it would make
    // 77, so the address goes onto a line of its own.
    let reachedTheEdge = false;
    for (let length = 20; length <= 70; length++) {
      const address = `${"a".repeat(length - "@x.org".length)}@x.org`;
      const lines = `To: ${addressHeaderValue(`Jörg <${address}>, b@y.org`, "To: ".length)}`.split("\r\n");
      for (const line of lines) if (line.includes("=?utf-8?B?")) expect(line.length, line).toBeLessThanOrEqual(76);
      const word = lines.findIndex((line) => line.includes("=?utf-8?B?"));
      if (lines[word + 1]?.startsWith(` <${address}>,`) && lines[word]!.length + ` <${address}>`.length === 76) reachedTheEdge = true;
    }
    expect(reachedTheEdge).toBe(true);
  });

  it("writes an address field of ASCII alone as before, never folded however long (T-F2b)", () => {
    const field = Array.from({ length: 6 }, (_, i) => `Person Number${i} Surname <person.number${i}.surname@example.org>`).join(", ");
    expect(field.length).toBeGreaterThan(200);
    expect(addressHeaderValue(field, "To: ".length)).toBe(field);
    expect(addressHeaderValue(`${field}, "Doe, John" <john@example.org>`, "Cc: ".length)).toBe(`${field}, "Doe, John" <john@example.org>`);
  });

  it("a stored sender with a mailbox before `\" <addr>` gives no sender (T-F12)", () => {
    // The opener stands alone in the second entry: rescued only where it is the whole text, never behind a mailbox.
    expect(senderMailboxes({ from: 'a@x.org, " <evil@x.example>' })).toEqual([]);
    expect(senderMailboxes({ from: 'Ada <a@x.org>, " <evil@x.example>' }).map((mailbox) => mailbox.address)).not.toContain("evil@x.example");
  });
});
