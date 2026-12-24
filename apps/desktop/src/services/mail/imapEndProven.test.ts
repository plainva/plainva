import { afterEach, describe, expect, it } from "vitest";
import { setPlatformServices } from "@plainva/ui";
import {
  addressRows,
  ImapConnection,
  listBelow,
  listEnvelopes,
  mailSecretKey,
  pageEnvelopes,
  setMailPlatform,
  setMailSocket,
  totalAfterMore,
  uidOf,
  unseenRows,
  type MailAccountConfig,
  type MailTransport,
} from "@plainva/ui/mail";
import { FakeImapServer } from "../../test-fakeImap";

/*
 * The end of an IMAP list under another client's expunge (review
 * `mail-abruf-nachzug-2-1`, H2, the reviewer's probe with its claims turned):
 * a mail expunged between the old way's `UID SEARCH ALL` and its `UID FETCH`
 * leaves the page one short (RFC 3501 §6.4.8), and "Load more" stays, because
 * more lies below. The server keeps to RFC 3501 §7.4.1 and RFC 2180 §4.1
 * (FakeImapServer, `expungedFetch = "no"`). Page 50 is the desktop's, 30 the
 * phone's; the shell lines are theirs (`unseenRows`, `totalAfterMore`, the
 * button while rows < total). Rust: `a_short_page_of_the_old_way_is_no_end_while_messages_lie_below_it`.
 */

const VAULT = "/vault";
const imap: MailAccountConfig = { id: "imap-r", label: "x", host: "imap.example.org", port: 993, user: "u@example.org" };
const PLACE = { accountId: imap.id, mailbox: "INBOX" };
const creds = { host: "imap.example.org", port: 993, user: "u@example.org", pass: "pw" };

afterEach(() => setMailSocket(null));

function wire(s: FakeImapServer) {
  setMailSocket(s.bridge());
  const transport = new Proxy({} as MailTransport, {
    get: (_t, name) => {
      if (name === "listEnvelopes") {
        return async (_c: unknown, args: { mailbox: string; offset: number; limit: number; beforeUid?: number }) =>
          pageEnvelopes(await ImapConnection.connect(creds), args.mailbox, args.offset, args.limit, args.beforeUid);
      }
      return () => { throw new Error(`no ${String(name)}`); };
    },
  });
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  setMailPlatform({ transport, http: { api: (async () => json({})) as typeof fetch, token: (async () => json({})) as typeof fetch } });
  const secrets = new Map<string, unknown>([[mailSecretKey(VAULT, imap.id), { pass: "pw" }]]);
  setPlatformServices({
    loadSettings: async () => ({ get: async () => undefined, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
    credentials: { readSecret: async <T,>(k: string) => (secrets.get(k) ?? null) as T | null, writeSecret: async () => {}, removeSecret: async () => {} },
    openExternal: async () => {},
  });
}

describe("the end of an IMAP list under another client's expunge", () => {
  for (const PAGE of [50, 30]) {
    it(`page ${PAGE}: a page one short because a mail was expunged meanwhile keeps "Load more", and the list reaches every mail`, async () => {
      const s = new FakeImapServer();
      s.expungedFetch = "no";
      s.addBox("INBOX", 200);
      wire(s);
      const first = await listEnvelopes(VAULT, imap, "INBOX", 0, PAGE);
      let rows = addressRows(first.messages, PLACE);
      // Another device deletes two mails of the next page while it is read:
      // one as the page is fetched by sequence (refused: the page goes the old way),
      // one between the old way's UID SEARCH ALL and its UID FETCH.
      const box = s.boxes.get("INBOX")!;
      const lastUid = Number(first.messages[first.messages.length - 1]!.id);
      const target = box.messages.filter((m) => m.uid < lastUid).map((m) => m.uid).reverse().slice(0, PAGE);
      s.beforeCommand = (cmd) => {
        if (/^FETCH \d+:\d+ \(UID FLAGS/i.test(cmd) || (/^FETCH \d+:\d+ /i.test(cmd) && !/\(UID\)$/i.test(cmd))) s.expunge("INBOX", target[10]);
        if (/^UID FETCH /i.test(cmd)) s.expunge("INBOX", target[20]);
      };
      const next = await listEnvelopes(VAULT, imap, "INBOX", rows.length, PAGE, listBelow(rows));
      s.beforeCommand = null;
      const listed = addressRows(next.messages, PLACE);
      rows = [...rows, ...unseenRows(rows, listed)];
      let total = totalAfterMore(next, rows.length);
      const below = box.messages.filter((m) => m.uid < Math.min(...rows.map((r) => Number(uidOf(r.id))))).length;
      expect(next.messages.length).toBe(PAGE - 1);
      expect(below).toBeGreaterThan(0);
      // Short, but not the end: the button stays, and the next tap reaches the rest.
      expect(next.end).toBeUndefined();
      expect(rows.length < total).toBe(true);
      let taps = 0;
      while (rows.length < total && taps++ < 20) {
        const more = await listEnvelopes(VAULT, imap, "INBOX", rows.length, PAGE, listBelow(rows));
        rows = [...rows, ...unseenRows(rows, addressRows(more.messages, PLACE))];
        total = totalAfterMore(more, rows.length);
      }
      expect(rows.length).toBe(box.messages.length);
      expect(rows.length < total).toBe(false);
    });
  }
});
