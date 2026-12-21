import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { setPlatformServices } from "@plainva/ui";
import {
  decodeHeaderBlock,
  fetchMessage,
  fieldMailboxes,
  listEnvelopes,
  mailboxesOfHead,
  parseMessage,
  readHeaderBlock,
  replyTarget,
  setMailPlatform,
  shownSender,
  type MailAccountConfig,
  type MailTransport,
} from "@plainva/ui/mail";

/**
 * One rule for field names and the end of a header, both shells (`headerLines.ts`, `header_lines.rs`). The SAME file
 * stands in the other shell. The tables are shared with the Rust side: `headerLinesCases.json` holds the forms,
 * `headerLinesFuzz.json` 2000 seeded random blocks.
 */
interface Case {
  id: string;
  raw: string;
  fields: Record<string, string>;
  uncertain: string[];
  head: number;
  lines: string;
}
const tableOf = (name: string) =>
  (JSON.parse(readFileSync(join(__dirname, "../../../../../packages/ui/src/mail", name), "utf8")) as { cases: Case[] }).cases;
const CASES = tableOf("headerLinesCases.json");
const FUZZ = tableOf("headerLinesFuzz.json");
const ALL = [...CASES, ...FUZZ];
const NAMED = ["subject", "from", "to", "reply-to"];

const text = (raw: string) => decodeHeaderBlock(new TextEncoder().encode(raw));
const sorted = (map: Map<string, string>) => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const only = <T,>(entries: Iterable<[string, T]>) => Object.fromEntries([...entries].filter(([name]) => NAMED.includes(name)));

/** The readers both shells had before (a02db7859): names trimmed with `trim`, the end at the first empty line. Of a field written twice, `first` or the last. */
function oldReading(raw: string, first: boolean): Map<string, string> {
  const m = /\r?\n\r?\n/.exec(raw);
  const head = /^\r?\n/.test(raw) ? "" : m ? raw.slice(0, m.index) : raw;
  let unfolded = "";
  let crs = 0;
  for (const c of head) {
    if (c === "\r") { crs++; continue; }
    if (c !== "\n") unfolded += "\r".repeat(crs);
    crs = 0;
    unfolded += c;
  }
  const out = new Map<string, string>();
  for (const line of unfolded.replace(/\n[ \t]+/g, " ").split("\n")) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    if (first && out.has(key)) continue;
    out.set(key, line.slice(i + 1).trim());
  }
  return out;
}

/** A value with its blanks, line ends and folds collapsed: how two readings of one line compare. */
const plain = (value: string | undefined) => value?.replace(/[\s﻿]+/g, " ").trim();

describe("reading a header block, both shells alike", () => {
  it("reads every form and every random block of the tables as the Rust side does", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(30);
    expect(FUZZ.length).toBe(2000);
    const wrong: string[] = [];
    for (const c of ALL) {
      const reading = readHeaderBlock(text(c.raw));
      const got = { fields: sorted(reading.fields), uncertain: [...reading.uncertain].sort(), head: reading.head.length };
      if (JSON.stringify(got) !== JSON.stringify({ fields: c.fields, uncertain: c.uncertain, head: c.head })) wrong.push(`${c.id}: ${JSON.stringify(got)}`);
    }
    expect(wrong).toEqual([]);
  });

  it("reads the lines the desktop hands on as the whole head, for the fields they are handed on for", () => {
    const wrong: string[] = [];
    for (const c of ALL) {
      const whole = readHeaderBlock(text(c.raw));
      const lines = readHeaderBlock(text(c.lines));
      const a = { fields: only(whole.fields), uncertain: [...whole.uncertain].filter((n) => NAMED.includes(n)).sort() };
      const b = { fields: only(lines.fields), uncertain: [...lines.uncertain].filter((n) => NAMED.includes(n)).sort() };
      if (JSON.stringify(a) !== JSON.stringify(b)) wrong.push(`${c.id}: ${JSON.stringify(a)} / ${JSON.stringify(b)}`);
    }
    expect(wrong).toEqual([]);
  });

  it("holds an address field certain only where the earlier readers, the first line and the last, read the same", () => {
    // mail-parser 1.0.5, the fourth reading, holds the Rust side to the same (`ends_the_header_where_mail_parser_does`).
    const wrong: string[] = [];
    let certain = 0;
    for (const c of ALL) {
      const reading = readHeaderBlock(text(c.raw));
      const first = oldReading(text(c.raw), true);
      const last = oldReading(text(c.raw), false);
      for (const name of ["from", "to", "reply-to"]) {
        if (reading.uncertain.has(name)) continue;
        certain++;
        const ours = plain(reading.fields.get(name));
        if (plain(first.get(name)) !== ours || plain(last.get(name)) !== ours) wrong.push(`${c.id} ${name}: ${ours} / ${first.get(name)} / ${last.get(name)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(certain).toBeGreaterThan(3000);
  });

  it("shows no sender and takes no mailbox where From is uncertain, on the phone's way and the desktop's", () => {
    const forms = ["bom-before-from-first", "cr-before-from-first", "cr-before-from-last", "vt-before-from", "nbsp-before-from", "from-twice", "crcrlf-throughout-from-in-body", "blank-line-under-no-field-ends"];
    for (const id of forms) {
      const c = CASES.find((entry) => entry.id === id)!;
      const phone = parseMessage(c.raw);
      expect(shownSender(phone.headers, phone.uncertain), id).toBe("");
      expect(fieldMailboxes(phone.headers, phone.uncertain, "from"), id).toEqual([]);
      const desktop = mailboxesOfHead(Buffer.from(c.lines, "utf8").toString("base64"), {});
      expect(desktop.fromList, id).toEqual([]);
    }
  });

  it("replies to the sender, never to a Reply-To only a lenient reading finds, on both ways", () => {
    for (const id of ["bom-before-reply-to", "crcrlf-throughout", "crcrlf-end-then-clean-line", "ff-end", "field-in-a-fold-under-junk", "lone-cr-in-a-line", "cr-blank-line-ends"]) {
      const c = CASES.find((entry) => entry.id === id)!;
      const phone = parseMessage(c.raw);
      const phoneMessage = { from: shownSender(phone.headers, phone.uncertain), fromList: fieldMailboxes(phone.headers, phone.uncertain, "from"), replyToList: fieldMailboxes(phone.headers, phone.uncertain, "reply-to") };
      const desktop = mailboxesOfHead(Buffer.from(c.lines, "utf8").toString("base64"), {});
      for (const message of [phoneMessage, { from: "", ...desktop }]) {
        const target = replyTarget(message);
        expect(target.replyTo, id).toBe(false);
        expect(target.mailboxes.map((mailbox) => mailbox.address).join(", "), id).not.toMatch(/evil|past/);
      }
    }
  });

  it("keeps a line of blanks under a field a fold, as mail-parser does, and the Reply-To after it (review mail-antwort-nachzug-2, F3)", () => {
    const c = CASES.find((entry) => entry.id === "blank-line-under-a-field-folds")!;
    const phone = parseMessage(c.raw);
    expect(phone.headers.get("subject")).toBe("Hello");
    expect(fieldMailboxes(phone.headers, phone.uncertain, "reply-to")).toEqual([{ address: "list@lists.example" }]);
    expect(phone.text?.trim()).toBe("Body text");
  });

  it("reads a forwarded From in the text of a mail with a clean end as text", () => {
    const c = CASES.find((entry) => entry.id === "clean-end-then-from-in-body")!;
    const phone = parseMessage(c.raw);
    expect(shownSender(phone.headers, phone.uncertain)).toBe("Ada <ada@example.org>");
  });

  it("stays linear: a head of 1 MB of fields, of carriage returns, of folds and a line of 1 MB of blanks read in well under a second", () => {
    const fields = "X-Long: " + "a".repeat(60) + "\r\n";
    const big = "From: a@x.org\r\n" + fields.repeat(Math.ceil(1_000_000 / fields.length)) + "\r\nbody\r\n";
    const crs = "From: a@x.org\r\n" + "\r".repeat(1_000_000) + "\nbody\r\n";
    const folds = "To: a@x.org,\r\n" + " b@y.org,\r\n".repeat(Math.ceil(1_000_000 / 11)) + "\r\n";
    // A line of 1 MB of blanks with no colon after them: the walk that asks whether mail-parser takes a line for a
    // field skips them once (a pattern that let the name take the blanks too was quadratic here).
    const blanks = "From: a@x.org\r\n" + "\f \t".repeat(Math.ceil(1_000_000 / 3)) + "x\r\n\r\n";
    for (const block of [big, crs, folds, blanks]) {
      const start = performance.now();
      readHeaderBlock(block);
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });
});

describe("what the desktop shows of the lines its Rust client hands on", () => {
  const account: MailAccountConfig = { id: "mail", label: "Mail", user: "person@example.test", host: "imap.example.test", port: 993 };
  beforeEach(() => {
    setPlatformServices({
      loadSettings: async () => ({ get: async () => undefined, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
      credentials: { readSecret: async <T,>() => ({ pass: "secret" }) as T, writeSecret: async () => {}, removeSecret: async () => {} },
      openExternal: async () => {},
    });
  });

  it("shows no sender mail-parser read where the lines say From is uncertain, in the list and the reader", async () => {
    const c = CASES.find((entry) => entry.id === "cr-before-from-last")!;
    const headLines = Buffer.from(c.lines, "utf8").toString("base64");
    // mail-parser takes `\rFrom:` for a field and the last of two: it reads the sender `evil@bad.example`.
    const own = { uid: 1, subject: "Hi", from: "evil@bad.example", dateTs: 1, seen: true, flagged: false, headLines };
    setMailPlatform({
      transport: {
        listEnvelopes: async () => ({ total: 1, unseen: 0, messages: [own] }),
        fetchMessage: async () => ({ ...own, to: "", text: "body", html: null, attachments: [] }),
      } as unknown as MailTransport,
      http: { api: fetch, token: fetch },
    });
    const listed = await listEnvelopes("vault", account, "INBOX", 0, 50);
    expect(listed.messages[0].from).toBe("");
    const message = await fetchMessage("vault", account, "INBOX", "1");
    expect(message.from).toBe("");
    expect(message.fromList).toEqual([]);
  });

  it("keeps the sender the transport read where From is certain", async () => {
    const lines = "From: Ada <ada@example.org>\r\n\rSubject: Urgent\r\n";
    const own = { uid: 1, subject: "Urgent", from: "Ada <ada@example.org>", dateTs: 1, seen: true, flagged: false, headLines: Buffer.from(lines, "utf8").toString("base64") };
    setMailPlatform({ transport: { listEnvelopes: async () => ({ total: 1, unseen: 0, messages: [own] }) } as unknown as MailTransport, http: { api: fetch, token: fetch } });
    const listed = await listEnvelopes("vault", account, "INBOX", 0, 50);
    expect(listed.messages[0].from).toBe("Ada <ada@example.org>");
  });
});
