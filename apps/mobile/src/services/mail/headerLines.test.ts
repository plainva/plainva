import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { setPlatformServices } from "@plainva/ui";
import { headerLinesTables } from "@plainva/ui/testing";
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
  /** The bytes of a block that is no valid UTF-8 (`raw` then shows it decoded). */
  rawHex?: string;
  fields: Record<string, string>;
  uncertain: string[];
  head: number;
  lines: string;
}
const TABLES = join(__dirname, "../../../../../packages/ui/src/mail");
const tableOf = (name: string) => (JSON.parse(readFileSync(join(TABLES, name), "utf8")) as { cases: Case[] }).cases;
const CASES = tableOf("headerLinesCases.json");
const FUZZ = tableOf("headerLinesFuzz.json");
const ALL = [...CASES, ...FUZZ];
const NAMED = ["subject", "from", "to", "reply-to"];
/** The fields the shells read out of a header (`head_fields` on the desktop, `parseMessage` and `pageEnvelopes` on the phone). */
const READ = ["from", "to", "cc", "reply-to", "subject", "date", "message-id", "in-reply-to", "references", "list-unsubscribe", "list-unsubscribe-post"];

/** The bytes of a case as written. */
const bytesOf = (c: Case) => (c.rawHex === undefined ? new TextEncoder().encode(c.raw) : Uint8Array.from(c.rawHex.match(/../g) ?? [], (b) => parseInt(b, 16)));
const text = (c: Case) => decodeHeaderBlock(bytesOf(c));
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
const plain = (value: string | undefined) => value?.replace(/[\s\uFEFF]+/g, " ").trim();

describe("reading a header block, both shells alike", () => {
  it("holds the tables its generator writes (PLAINVA_WRITE_HEADER_TABLES=1 writes them)", () => {
    const tables = headerLinesTables();
    if (process.env.PLAINVA_WRITE_HEADER_TABLES === "1") {
      writeFileSync(join(TABLES, "headerLinesCases.json"), tables.cases);
      writeFileSync(join(TABLES, "headerLinesFuzz.json"), tables.fuzz);
    }
    expect(readFileSync(join(TABLES, "headerLinesCases.json"), "utf8")).toBe(tables.cases);
    expect(readFileSync(join(TABLES, "headerLinesFuzz.json"), "utf8")).toBe(tables.fuzz);
  });

  it("reads the fold forms as set down by hand, not as the generator wrote them (review 2, F9)", () => {
    // [raw, the uncertain fields, fields that must read so]; the same list stands in header_lines.rs.
    const forms: Array<[string, string, string[], Record<string, string>]> = [
      // What follows a lone CR in a fold under a field is a line of its own for a reader that ends lines there.
      ["lone CR in a fold", "Subject: hi\r\n x\rFrom: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n", ["from", "subject"], {}],
      // A fold under a line that is no field (a byte-order mark before its name) still counts.
      ["fold under a BOM field", "\uFEFFX: a\r\n\tFrom: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n", ["from", "x"], {}],
      // A fold under a field continues it (H1).
      ["fold begins with To", "Subject: s\r\n To: x\r\nTo: me@x.org\r\n\r\nbody\r\n", [], { to: "me@x.org", subject: "s To: x" }],
      ["fold begins with From", "X:a\r\n\tFrom:b\r\nFrom: ada@x.org\r\n\r\nbody\r\n", [], { from: "ada@x.org" }],
      ["fold begins with Reply-To", "From: a@x.org\r\nX-Note: n\r\n\tReply-To: r@x.org\r\nReply-To: list@lists.example\r\n\r\nbody\r\n", [], { from: "a@x.org", "reply-to": "list@lists.example" }],
      ["oversigned DKIM list", "DKIM-Signature: v=1; d=example.org;\r\n\th=from:from:reply-to:subject:\r\n\t to:to:cc;\r\n\tb=AbCd\r\nFrom: Ada <ada@example.org>\r\nTo: bob@example.net\r\nSubject: s\r\n\r\nbody\r\n", [], { from: "Ada <ada@example.org>", to: "bob@example.net" }],
    ];
    for (const [name, raw, uncertain, fields] of forms) {
      const reading = readHeaderBlock(decodeHeaderBlock(new TextEncoder().encode(raw)));
      expect([...reading.uncertain].sort(), name).toEqual(uncertain);
      for (const [field, value] of Object.entries(fields)) expect(plain(reading.fields.get(field)), `${name} ${field}`).toBe(value);
    }
  });

  it("holds every field of a signed or relayed head certain, as the earlier readers read it (review 1, F5)", () => {
    // DKIM and ARC fold their h= list, Received and Authentication-Results their clauses; a fold that begins with a
    // name (`\t to:to:cc:`) continues the field above it and is no field of its own.
    const heads = CASES.filter((c) => /^(signed|relayed)-/.test(c.id));
    expect(heads.length).toBeGreaterThanOrEqual(7);
    for (const c of heads) {
      const reading = readHeaderBlock(text(c));
      // A field the head carries more than once (Received, a second signature) is uncertain by the rule and read by no
      // shell; the fields the shells read are all certain.
      expect([...reading.uncertain].filter((name) => READ.includes(name)), c.id).toEqual([]);
      for (const [first, name] of [true, false].flatMap((f) => ["from", "to", "reply-to", "subject"].map((n) => [f, n] as const))) {
        expect(plain(reading.fields.get(name)), `${c.id} ${name}`).toBe(plain(oldReading(text(c), first).get(name)));
      }
      const phone = parseMessage(bytesOf(c));
      expect(shownSender(phone.headers, phone.uncertain), c.id).toBe("Ada Lovelace <ada@example.org>");
      const desktop = mailboxesOfHead(Buffer.from(c.lines, "utf8").toString("base64"), {});
      expect(desktop.fromList, c.id).toEqual([{ name: "Ada Lovelace", address: "ada@example.org" }]);
      expect(desktop.replyToList, c.id).toEqual([{ address: "discuss@lists.example" }]);
      expect(desktop.toList?.map((m) => m.address), c.id).toEqual(["bob@example.net", "carol@example.net"]);
    }
  });

  it("reads every form and every random block of the tables as the Rust side does", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(30);
    expect(FUZZ.length).toBe(2000);
    const wrong: string[] = [];
    for (const c of ALL) {
      const reading = readHeaderBlock(text(c));
      const got = { fields: sorted(reading.fields), uncertain: [...reading.uncertain].sort(), head: reading.head.length };
      if (JSON.stringify(got) !== JSON.stringify({ fields: c.fields, uncertain: c.uncertain, head: c.head })) wrong.push(`${c.id}: ${JSON.stringify(got)}`);
    }
    expect(wrong).toEqual([]);
  });

  it("reads the lines the desktop hands on as the whole head, for the fields they are handed on for", () => {
    const wrong: string[] = [];
    for (const c of ALL) {
      const whole = readHeaderBlock(text(c));
      const lines = readHeaderBlock(decodeHeaderBlock(new TextEncoder().encode(c.lines)));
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
      const reading = readHeaderBlock(text(c));
      const first = oldReading(text(c), true);
      const last = oldReading(text(c), false);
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
      const phone = parseMessage(bytesOf(c));
      expect(shownSender(phone.headers, phone.uncertain), id).toBe("");
      expect(fieldMailboxes(phone.headers, phone.uncertain, "from"), id).toEqual([]);
      const desktop = mailboxesOfHead(Buffer.from(c.lines, "utf8").toString("base64"), {});
      expect(desktop.fromList, id).toEqual([]);
    }
  });

  it("replies to the sender, never to a Reply-To only a lenient reading finds, on both ways", () => {
    for (const id of ["bom-before-reply-to", "crcrlf-throughout", "crcrlf-end-then-clean-line", "ff-end", "field-in-a-fold-under-junk", "lone-cr-in-a-line", "cr-blank-line-ends"]) {
      const c = CASES.find((entry) => entry.id === id)!;
      const phone = parseMessage(bytesOf(c));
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
    const phone = parseMessage(bytesOf(c));
    expect(phone.headers.get("subject")).toBe("Hello");
    expect(fieldMailboxes(phone.headers, phone.uncertain, "reply-to")).toEqual([{ address: "list@lists.example" }]);
    expect(phone.text?.trim()).toBe("Body text");
  });

  it("reads a forwarded From in the text of a mail with a clean end as text", () => {
    const c = CASES.find((entry) => entry.id === "clean-end-then-from-in-body")!;
    const phone = parseMessage(bytesOf(c));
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
    const message = await fetchMessage("vault", account, "INBOX", { id: "1", uidValidity: 0 });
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
