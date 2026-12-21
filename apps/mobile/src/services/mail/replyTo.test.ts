import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildReplyNoteContent,
  fieldMailboxes,
  graphMailboxes,
  mailboxesOfHead,
  parseMessage,
  replyAddress,
  replyAllRecipients,
  replyFieldText,
  replyTarget,
  type MailMessage,
} from "@plainva/ui/mail";

/**
 * A reply goes where the mail says replies go: its `Reply-To` where that names a readable address, else its sender,
 * as every common mail program does it. `Reply-To` is read as `From` is: into mailboxes, out of the header as sent,
 * by one reader on both IMAP ways (the phone's transport, the desktop's head lines) and from Graph's own fields;
 * its shown text is never an address field (review mail-reply-to-1, H1). The SAME file stands in the other shell.
 */
const FROM = "Ada <ada@example.org>";
const TO = "list@lists.example, me@example.org";
const SELF = "me@example.org";

type Read = Pick<MailMessage, "from" | "fromList" | "to" | "toList" | "replyToList">;

/** The phone's way: its own header reader, as `fetchMessage` in `net/imap.ts` reads `Reply-To`. */
function phoneRead(raw: string): Read {
  const parsed = parseMessage(raw);
  const h = parsed.headers;
  return {
    from: FROM,
    to: TO,
    fromList: fieldMailboxes(h, parsed.uncertain, "from") ?? [],
    toList: fieldMailboxes(h, parsed.uncertain, "to") ?? [],
    ...(h.has("reply-to") || parsed.uncertain.has("reply-to") ? { replyToList: fieldMailboxes(h, parsed.uncertain, "reply-to") ?? [] } : {}),
  };
}

/** The desktop's way: the head lines its Rust client hands on (`shown_head_lines`: the head as sent), read by `mailboxesOfHead`. */
function desktopRead(raw: string): Read {
  const head = raw.slice(0, raw.indexOf("\r\n\r\n") + 2);
  return { from: FROM, to: TO, ...mailboxesOfHead(Buffer.from(head, "utf8").toString("base64"), {}) };
}

/** Raw heads and the lines the desktop's Rust filter hands on for them (test `hands_on_the_head_lines_of_every_shared_case`). */
const HEAD_CASES = (JSON.parse(readFileSync(join(__dirname, "../../../../../packages/ui/src/mail/headLinesCases.json"), "utf8")) as {
  cases: Array<{ id: string; raw: string; lines: string; reply: string; replyTo: boolean }>;
}).cases;

/**
 * The review's forms (review-mail-reply-to-1, `cases.json`) with where a reply must go. `reply` is the desktop's
 * reply field (addresses); `replyTo` whether that is the Reply-To. Never an address a name only spoke of.
 */
const FORMS: Array<{ id: string; head: string; reply: string; replyTo: boolean }> = [
  { id: "spoof-quoted-addr-name", head: 'Reply-To: "chef@firma.de" <angreifer@boese.example>', reply: "angreifer@boese.example", replyTo: true },
  { id: "spoof-unquoted-addr-name", head: "Reply-To: chef@firma.de <angreifer@boese.example>", reply: "angreifer@boese.example", replyTo: true },
  { id: "spoof-encoded-addr-name", head: "Reply-To: =?UTF-8?Q?chef=40firma.de?= <angreifer@boese.example>", reply: "angreifer@boese.example", replyTo: true },
  { id: "encoded-comma-extra", head: "Reply-To: =?UTF-8?Q?a=40evil.example=2C?= <real@example.org>", reply: "real@example.org", replyTo: true },
  { id: "encoded-semicolon-extra", head: "Reply-To: =?UTF-8?Q?x=3B_y=40evil.example?= <real@example.org>", reply: "real@example.org", replyTo: true },
  { id: "encoded-quote-angle", head: "Reply-To: =?UTF-8?Q?a=22_=3Cevil=40evil.example=3E_=22?= <real@example.org>", reply: "real@example.org", replyTo: true },
  { id: "encoded-angle-name", head: "Reply-To: =?UTF-8?Q?=3Cevil=40evil.example=3E?= <real@example.org>", reply: "real@example.org", replyTo: true },
  { id: "rlo-name", head: "Reply-To: =?UTF-8?Q?=E2=80=AEgro.mrif=40fehc?= <angreifer@boese.example>", reply: "angreifer@boese.example", replyTo: true },
  { id: "zwsp-address", head: "Reply-To: e​@example.org", reply: "ada@example.org", replyTo: false },
  {
    id: "long-name",
    head: 'Reply-To: "chef@firma.de Geschaeftsfuehrung Firma GmbH Hauptsitz Muenchen Abteilung Einkauf und Controlling Zentrale Verwaltung Bereich Finanzen" <angreifer@boese.example>',
    reply: "angreifer@boese.example",
    replyTo: true,
  },
  { id: "several", head: "Reply-To: a@x.example, b@y.example", reply: "a@x.example, b@y.example", replyTo: true },
  { id: "quoted-comma", head: 'Reply-To: "Doe, John" <j@x.example>', reply: "j@x.example", replyTo: true },
  { id: "escaped-quote", head: 'Reply-To: "A \\"B\\" C" <a@x.example>', reply: "a@x.example", replyTo: true },
  { id: "group", head: "Reply-To: Team: a@x.example, b@y.example;", reply: "a@x.example, b@y.example", replyTo: true },
  { id: "empty-group", head: "Reply-To: undisclosed-recipients:;", reply: "ada@example.org", replyTo: false },
  { id: "blank", head: "Reply-To: ", reply: "ada@example.org", replyTo: false },
  { id: "only-name", head: "Reply-To: Kein Empfaenger", reply: "ada@example.org", replyTo: false },
  { id: "invalid-angle", head: "Reply-To: <not an address>", reply: "ada@example.org", replyTo: false },
  { id: "only-angle", head: "Reply-To: <a@x.example>", reply: "a@x.example", replyTo: true },
  { id: "comment-comma", head: "Reply-To: a@x.example (Kommentar, b@evil.example)", reply: "a@x.example", replyTo: true },
  { id: "duplicate", head: "Reply-To: first@x.example\r\nReply-To: second@y.example", reply: "ada@example.org", replyTo: false },
  { id: "lowercase", head: "reply-to: list@lists.example", reply: "list@lists.example", replyTo: true },
  { id: "idn", head: "Reply-To: user@bücher.example", reply: "user@bücher.example", replyTo: true },
  { id: "idn-encoded", head: "Reply-To: =?UTF-8?Q?M=C3=BCller=2C_Hans?= <h@x.example>", reply: "h@x.example", replyTo: true },
  { id: "same-as-from", head: "Reply-To: Ada <ada@example.org>", reply: "ada@example.org", replyTo: true },
  { id: "self", head: "Reply-To: me@example.org", reply: "me@example.org", replyTo: true },
  { id: "list", head: "Reply-To: Plainva-Liste <list@lists.example>", reply: "list@lists.example", replyTo: true },
  // A line break in a field, even inside a quoted name, makes it no field: the reply goes to the sender (mail-antwort-nachzug-3, H1).
  { id: "bare-cr-name", head: 'Reply-To: "A\rB" <a@x.example>', reply: "ada@example.org", replyTo: false },
  { id: "folded", head: 'Reply-To: "Support"\r\n <help@x.example>,\r\n ticket@x.example', reply: "help@x.example, ticket@x.example", replyTo: true },
  { id: "unreadable-plus-readable", head: "Reply-To: <a\u0001@x.example>, list@lists.example", reply: "list@lists.example", replyTo: true },
  { id: "name-equals-address", head: "Reply-To: t@x.example <t@x.example>", reply: "t@x.example", replyTo: true },
  { id: "control-in-name-encoded", head: "Reply-To: =?UTF-8?Q?Eve=07?= <e@x.example>", reply: "e@x.example", replyTo: true },
];

describe("where a reply goes", () => {
  it("reads the lines the Rust filter hands on as the phone reads the raw head (headLinesCases.json, G1)", () => {
    const wrong: string[] = [];
    for (const c of HEAD_CASES) {
      const phone = phoneRead(c.raw);
      const desktop = { from: FROM, to: TO, ...mailboxesOfHead(Buffer.from(c.lines, "utf8").toString("base64"), {}) };
      for (const [way, message] of [["phone", phone], ["desktop", desktop]] as const) {
        const target = replyTarget(message);
        const got = { reply: replyAddress(target.mailboxes), replyTo: target.replyTo };
        if (JSON.stringify(got) !== JSON.stringify({ reply: c.reply, replyTo: c.replyTo })) wrong.push(`${c.id} (${way}): ${JSON.stringify(got)}`);
      }
      if (JSON.stringify(phone.replyToList) !== JSON.stringify(desktop.replyToList)) wrong.push(`${c.id}: ${JSON.stringify(phone.replyToList)} / ${JSON.stringify(desktop.replyToList)}`);
    }
    expect(wrong).toEqual([]);
    expect(HEAD_CASES.length).toBeGreaterThanOrEqual(6);
  });

  it("reads every form of the review alike on both IMAP ways, and replies where the mail says, never to a name", () => {
    const wrong: string[] = [];
    for (const form of FORMS) {
      const raw = `From: ${FROM}\r\nTo: ${TO}\r\n${form.head}\r\nSubject: s\r\n\r\nText\r\n`;
      const phone = phoneRead(raw);
      const desktop = desktopRead(raw);
      if (JSON.stringify(phone.replyToList) !== JSON.stringify(desktop.replyToList)) {
        wrong.push(`${form.id}: the shells read ${JSON.stringify(phone.replyToList)} / ${JSON.stringify(desktop.replyToList)}`);
      }
      for (const [way, message] of [["phone", phone], ["desktop", desktop]] as const) {
        const target = replyTarget(message);
        // The phone's field and the reply note: a Reply-To as addresses alone (F1); the sender with its name.
        const field = form.replyTo ? form.reply : FROM;
        // Reply all: a Reply-To of only the own address keeps the sender (F3).
        const lead = form.id === "self" ? "ada@example.org" : form.reply;
        const all = [...new Set([...lead.split(", "), "list@lists.example"])].join(", ");
        const note = /^to: (.*)$/m.exec(buildReplyNoteContent({ subject: "s", text: "x", html: null, ...message }, "2026-12-19"))?.[1] ?? "";
        const got = { reply: replyAddress(target.mailboxes), replyTo: target.replyTo, field: replyFieldText(target), all: replyAllRecipients(message, SELF), note };
        const expected = { reply: form.reply, replyTo: form.replyTo, field, all, note: field };
        if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${form.id} (${way}): ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(FORMS).toHaveLength(32);
  });

  it("a Reply-To written twice is no Reply-To on either way: the reply goes to the sender the reader shows (F2)", () => {
    const raw = `From: ${FROM}\r\nReply-To: first@x.example\r\nReply-To: second@y.example\r\n\r\nText\r\n`;
    expect(phoneRead(raw).replyToList).toEqual([]);
    expect(desktopRead(raw).replyToList).toEqual([]);
    expect(replyAddress(replyTarget(phoneRead(raw)).mailboxes)).toBe("ada@example.org");
  });

  it("an address written twice, in two spellings, stands once in the reply field (G3)", () => {
    const target = replyTarget({ from: FROM, replyToList: [{ address: "Me@Self.Example" }, { name: "Me", address: "ME@SELF.EXAMPLE" }, { address: "b@y.example" }] });
    expect(replyAddress(target.mailboxes)).toBe("Me@Self.Example, b@y.example");
    expect(replyFieldText(target)).toBe("Me@Self.Example, b@y.example");
  });

  it("a Reply-To line run into the next by a bare CR is no group and takes no reply from the sender (G5), on both ways", () => {
    const raw = `From: ${FROM}\r\nReply-To: list@lists.example\rReply-To: evil@x.example\r\nSubject: s\r\n\r\nText\r\n`;
    for (const message of [phoneRead(raw), desktopRead(raw)]) {
      const target = replyTarget(message);
      expect(target.replyTo).toBe(false);
      expect(replyAddress(target.mailboxes)).toBe("ada@example.org");
    }
  });

  it("no line run into a field, by a bare CR or by a fold after an address, ever decides where a reply goes (mail-antwort-nachzug-3 H1), on both ways", () => {
    const replyTo = [
      "list@lists.example\rReply-To: <evil@x.example>\rX-Mailer: foo",
      "Bob <bob@x.org>\rReply-To: <evil@x.example>\rX: y",
      "bob@x.org\rReply-To: Evil <evil@x.example>\rX-Mailer: z",
      "Support\rReply-To: <evil@x.example>\rX: y",
      "Support\rReply-To: evil@x.example",
      "<\rReply-To: evil@x.example",
      "<)\r\n From: evil@x.example",
      "<list>\r\n From: evil@x.example",
    ];
    for (const value of replyTo) {
      const raw = `From: ${FROM}\r\nReply-To: ${value}\r\nSubject: s\r\n\r\nText\r\n`;
      // A fold that reads as `From:` once trimmed (the old reading of both shells) makes the sender uncertain
      // (mail-kopf-feldname): the reply then goes to no one rather than to an address any reading could take.
      const sender = /\n From:/.test(value) ? [] : [{ name: "Ada", address: "ada@example.org" }];
      for (const message of [phoneRead(raw), desktopRead(raw)]) {
        expect(replyTarget(message)).toEqual({ mailboxes: sender, replyTo: false });
      }
    }
    const folded = `From: bob@x.org\r\n From: <evil@x.example>\r\n Date: Mon\r\nSubject: s\r\n\r\nText\r\n`;
    for (const message of [phoneRead(folded), desktopRead(folded)]) {
      // What the fold left is one entry, read as written: no address a server takes, never the injected one.
      expect(message.fromList?.map((mailbox) => mailbox.address)).not.toContain("evil@x.example");
      expect(replyAddress(replyTarget(message).mailboxes)).not.toContain("evil");
    }
  });

  it("a Reply-To whose address is an encoded word takes no reply from the sender (G6), on both ways", () => {
    const raw = `From: ${FROM}\r\nReply-To: list@=?utf-8?B?bGlzdHMuZXhhbXBsZQ==?=\r\nSubject: s\r\n\r\nText\r\n`;
    for (const message of [phoneRead(raw), desktopRead(raw)]) {
      expect(replyTarget(message)).toEqual({ mailboxes: [{ name: "Ada", address: "ada@example.org" }], replyTo: false });
    }
  });

  it("a stored text with a quote that never closes keeps its address; what the quote holds never becomes one (mail-antwort-nachzug-2 F5)", () => {
    const stored = { from: '" <bob@x.org>', to: '" <c@y.org>, Dee <d@z.org>, me@example.org' };
    expect(replyAddress(replyTarget(stored).mailboxes)).toBe("bob@x.org");
    // The open quote holds the rest of the text, which is no `{name} <{address}>` the desktop stored: no address
    // from it, and the recipients it holds are missing visibly (mail-antwort-nachzug-3, F1).
    expect(replyAllRecipients(stored, SELF)).toBe("bob@x.org");
    expect(replyAddress(replyTarget({ from: "Bob ( <bob@x.org>" }).mailboxes)).toBe("bob@x.org");
  });

  it("a stored text whose open quote or comment may hold the <…> gives no address from it (mail-antwort-nachzug-3, F1)", () => {
    for (const from of ['"Bank Support <evil@x.example>', "(Support <evil@x.example>", '"support@bank.example (Kundenservice) <evil@x.example>', '"Eve <evil@x.example> ', 'Bob "<evil@x.example>']) {
      expect(replyAddress(replyTarget({ from }).mailboxes)).not.toContain("evil@x.example");
    }
    const stored = { from: FROM, to: 'Dee <d@z.org>, "Eve <evil@x.example>' };
    expect(replyAllRecipients(stored, SELF)).toBe("ada@example.org, d@z.org");
  });

  it("a message stored before Reply-To was read replies to the sender, as before", () => {
    expect(replyTarget({ from: FROM })).toEqual({ mailboxes: [{ name: "Ada", address: "ada@example.org" }], replyTo: false });
  });

  it("reply all: Reply-To in place of the sender, the own address and doubles out; a Reply-To of only the own address keeps the sender (F3)", () => {
    const list = { from: FROM, to: TO, replyToList: [{ name: "Plainva-Liste", address: "list@lists.example" }] };
    expect(replyAllRecipients(list, SELF)).toBe("list@lists.example");
    expect(replyAllRecipients({ ...list, to: "bob@example.org, ME@example.org" }, SELF)).toBe("list@lists.example, bob@example.org");
    expect(replyAllRecipients({ from: FROM, to: "bob@example.org", replyToList: [{ address: "ME@example.org" }] }, SELF)).toBe("ada@example.org, bob@example.org");
    expect(replyAllRecipients({ from: FROM, to: "bob@example.org" }, SELF)).toBe("ada@example.org, bob@example.org");
  });

  it("Graph: its replyTo mailboxes are read as its from is, a name with a comma stays one, a name without an address none", () => {
    const replyToList = graphMailboxes([
      { emailAddress: { name: "Support, Plainva", address: "help@example.org" } },
      { emailAddress: { name: "t@example.org", address: "t@example.org" } },
      { emailAddress: { name: "Nur ein Name" } },
      {},
    ]);
    expect(replyToList).toEqual([{ name: "Support, Plainva", address: "help@example.org" }, { address: "t@example.org" }]);
    const target = replyTarget({ from: FROM, replyToList });
    expect(replyAddress(target.mailboxes)).toBe("help@example.org, t@example.org");
    expect(replyFieldText(target)).toBe("help@example.org, t@example.org");
  });
});
