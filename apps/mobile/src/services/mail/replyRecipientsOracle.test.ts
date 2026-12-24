import { describe, expect, it } from "vitest";
import {
  envelopeRecipients,
  graphMailboxes,
  headerMailboxes,
  readableAddress,
  replyAddress,
  replyAllRecipients,
  replyRecipient,
  senderMailboxes,
  type MailAddress,
} from "@plainva/ui/mail";

/**
 * A name never decides where a reply goes (review mail-antwort-nachzug-1, H1): the review's oracle, kept as a
 * regression test. For every combination of names and addresses a sender and its recipients can carry, the message is
 * built the way each way of reading one builds it:
 *  - the shown text, its name unquoted, as the desktop (`address_reading`), Graph (`addressLabel`) and the phone after
 *    decoding an encoded word show it, or quoted as the phone shows a raw header;
 *  - the mailboxes, read from a raw header with the name quoted or as an encoded word (`headerMailboxes`, both
 *    shells' IMAP) or from Graph's fields (`graphMailboxes`), or none at all (a message stored before them).
 * Then the reply (desktop and phone), reply all and the reply note's field must go to exactly the readable addresses
 * of the mailboxes — with the mailboxes — or to no address beyond them — without. The SAME file stands in the other
 * shell.
 */
const NAMES = [
  "",
  "Anna",
  "Doe, John",
  "Roe; Jane",
  'Say "hi"',
  "Jörg Müller",
  "Team: X",
  "a<b",
  "x>y",
  "(c)",
  "evil@attacker.example, Bob",
  "evil@attacker.example; Bob",
  "Bob, evil@attacker.example",
  "Re: evil@attacker.example;",
  "Mallory <m@evil.example>",
  "‮RTL",
  "A\\B",
  "  sp  ",
  "me@self.example, Bob",
  "N".repeat(300),
  "李雷",
  "bob@x.org",
];
const ADDRS = ["bob@x.org", "Me@Self.Example", "anna@example.org", "jörg@bücher.example", "user@[IPv6:2001:db8::1]", "a+tag@x.org", "o'neil@x.org", '"quoted local"@x.org'];
const SELF = "me@self.example";

type Box = { name?: string; address: string };
const pick = <T,>(list: readonly T[], i: number): T => list[i % list.length]!;

const unquoted = (list: Box[]) => list.map((m) => (m.name ? `${m.name} <${m.address}>` : m.address)).join(", ");
const quote = (name: string) => (/^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ ]+$/.test(name) ? name : `"${name.replace(/[\\"]/g, (c) => "\\" + c)}"`);
const quotedHeader = (list: Box[]) => list.map((m) => (m.name ? `${quote(m.name)} <${m.address}>` : m.address)).join(", ");
const encodedHeader = (list: Box[]) => list.map((m) => (m.name ? `=?utf-8?B?${Buffer.from(m.name).toString("base64")}?= <${m.address}>` : m.address)).join(", ");
const graphFields = (list: Box[]) => graphMailboxes(list.map((m) => ({ emailAddress: { ...(m.name ? { name: m.name } : {}), address: m.address } })));

/** The ways a message's mailboxes come: from a raw header (two forms), from Graph, or not at all. */
const READ: ReadonlyArray<readonly [string, ((list: Box[]) => MailAddress[]) | undefined]> = [
  ["imap-quoted", (list) => headerMailboxes(quotedHeader(list))],
  ["imap-encoded", (list) => headerMailboxes(encodedHeader(list))],
  ["graph", graphFields],
  ["stored-before", undefined],
];
const SHOWN: ReadonlyArray<readonly [string, (list: Box[]) => string]> = [
  ["unquoted", unquoted],
  ["quoted", quotedHeader],
];

const addressesOf = (list: Box[]) => new Set(list.map((m) => m.address.toLowerCase()).filter((a) => readableAddress(a)));
const sent = (field: string) => envelopeRecipients({ to: field }).map((a) => a.toLowerCase());

describe("a name never decides where a reply goes", () => {
  it("on every way a message is read and shown, for reply, reply all and the reply note", () => {
    let runs = 0;
    const wrong: string[] = [];
    for (let i = 0; i < NAMES.length; i++)
      for (let j = 0; j < ADDRS.length; j++)
        for (let k = 0; k < 6; k++) {
          const from: Box[] = [{ ...(NAMES[i] ? { name: NAMES[i] } : {}), address: ADDRS[j]! }];
          const to: Box[] = [
            { ...(pick(NAMES, i + k + 1) ? { name: pick(NAMES, i + k + 1) } : {}), address: pick(ADDRS, j + k) },
            { ...(pick(NAMES, i * 3 + k) ? { name: pick(NAMES, i * 3 + k) } : {}), address: "Me@Self.Example" },
          ];
          if (k % 2) to.push({ ...(pick(NAMES, k * 5) ? { name: pick(NAMES, k * 5) } : {}), address: pick(ADDRS, k + 2) });
          const wantFrom = addressesOf(from);
          const wantAll = new Set([...wantFrom, ...addressesOf(to)].filter((a) => a !== SELF));
          for (const [shownAs, shown] of SHOWN)
            for (const [readAs, readList] of READ) {
              runs++;
              const message = {
                from: shown(from),
                to: shown(to),
                ...(readList ? { fromList: readList(from), toList: readList(to) } : {}),
              };
              const where = `${shownAs}/${readAs} ${JSON.stringify(message.from)} → ${JSON.stringify(message.to)}`;
              const fields = {
                reply: sent(replyAddress(senderMailboxes(message))),
                phoneReply: sent(replyRecipient(senderMailboxes(message))),
                replyAll: sent(replyAllRecipients(message, SELF)),
              };
              for (const [path, got] of Object.entries(fields)) {
                const want = path === "replyAll" ? wantAll : wantFrom;
                const extra = got.filter((a) => !want.has(a));
                if (extra.length > 0) wrong.push(`${path} ${where}: extra ${extra.join(", ")}`);
                // With the mailboxes read, nothing readable is lost either.
                if (readList && [...want].some((a) => !got.includes(a))) wrong.push(`${path} ${where}: lost ${[...want].filter((a) => !got.includes(a)).join(", ")}`);
              }
            }
        }
    expect(runs).toBe(NAMES.length * ADDRS.length * 6 * SHOWN.length * READ.length);
    expect(wrong.slice(0, 10)).toEqual([]);
  });
});
