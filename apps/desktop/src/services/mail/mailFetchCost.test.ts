import { appendFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ImapConnection, createSocketMailTransport, pageEnvelopes, releaseSocketSessions, setMailSocket, type RawImapEnvelopePage } from "@plainva/ui/mail";
import { FakeImapServer, modelMs, type FakeImapCounters } from "../../test-fakeImap";

/**
 * What one read of a mail list costs, counted against a played server (plan
 * `mail-abruf`, 2026-12-18; the maintainer: "the mail fetch is incredibly
 * slow"). Round trips, bytes and the phone's bridge calls, for a folder of
 * 200, 5 000 and 50 000 messages, on the phone's path (the shared TypeScript
 * client over the socket bridge) and on the desktop's (the command sequence of
 * `mail_list_envelopes` in `mail_imap.rs`, played over the same server).
 *
 * The bounds below are the ceiling each path must stay under; the numbers
 * themselves go to the report when `MAIL_FETCH_REPORT` is set.
 */

const creds = { host: "imap.example.org", port: 993, user: "me@example.org", pass: "pw" };
const SIZES = [200, 5_000, 50_000] as const;
const LINK = { mobile: { rttMs: 120, mbit: 10, bridgeCallMs: 2 }, desktop: { rttMs: 40, mbit: 50 } };
const report: Record<string, unknown>[] = [];

function snapshot(c: FakeImapCounters) {
  return { connections: c.connections, commands: c.commands, bytesToClient: c.bytesToClient, bytesFromClient: c.bytesFromClient, bridgeReads: c.bridgeReads, log: c.log.map((l) => l.replace(/^(UID FETCH )\S{40,}/, "$1<set>")) };
}

afterEach(async () => {
  await releaseSocketSessions();
  setMailSocket(null);
  if (process.env.MAIL_FETCH_REPORT && report.length) {
    // A path: the numbers go to that file, one JSON line per test (the report of the plan).
    appendFileSync(process.env.MAIL_FETCH_REPORT, JSON.stringify(report.splice(0)) + "\n");
  }
});

describe("the cost of reading a mail list", () => {
  it.each(SIZES)("phone, %i messages: first open, refresh, next page", async (size) => {
    expect.hasAssertions();
    const s = new FakeImapServer();
    s.addBox("INBOX", size, { unseenEvery: 7, gapEvery: 3 });
    setMailSocket(s.bridge());
    s.resetCounters();
    const t = createSocketMailTransport();
    await t.checkLogin(creds);
    const first = await t.listEnvelopes(creds, { mailbox: "INBOX", offset: 0, limit: 30 });
    const open = snapshot(s.counters);
    s.resetCounters();
    await t.listEnvelopes(creds, { mailbox: "INBOX", offset: 0, limit: 30 });
    const refresh = snapshot(s.counters);
    s.resetCounters();
    const next = await t.listEnvelopes(creds, { mailbox: "INBOX", offset: 30, limit: 30, beforeUid: first.messages[first.messages.length - 1].uid });
    const more = snapshot(s.counters);
    report.push({ path: "phone", size, open, refresh, more, ms: { open: modelMs(open as FakeImapCounters, LINK.mobile), refresh: modelMs(refresh as FakeImapCounters, LINK.mobile) } });
    expect(first.messages).toHaveLength(30);
    expect(next.messages[0].uid).toBeLessThan(first.messages[29].uid);
  });

  it.each(SIZES)("desktop command sequence, %i messages: first open and refresh", async (size) => {
    expect.hasAssertions();
    const s = new FakeImapServer();
    s.addBox("INBOX", size, { unseenEvery: 7, gapEvery: 3 });
    setMailSocket(s.bridge());
    s.resetCounters();
    const conn = await ImapConnection.connect(creds);
    // `mail_check_login`: LIST "*".
    await conn.command('LIST "" "*"');
    // `list_page` (mail_imap.rs, plan mail-abruf part 2): EXAMINE, SEARCH UNSEEN, FETCH of the newest 50 by sequence number.
    const page = async () => {
      const { exists } = await conn.examine("INBOX");
      await conn.command("SEARCH UNSEEN");
      await conn.command(`FETCH ${Math.max(1, exists - 49)}:${exists} (UID FLAGS BODYSTRUCTURE INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.1024>)`);
    };
    await page();
    const open = snapshot(s.counters);
    s.resetCounters();
    await conn.command("NOOP"); // the pool's health check before reuse (mail_imap.rs)
    await page();
    const refresh = snapshot(s.counters);
    report.push({ path: "desktop", size, open, refresh, ms: { open: modelMs(open as FakeImapCounters, LINK.desktop), refresh: modelMs(refresh as FakeImapCounters, LINK.desktop) } });
    expect(refresh.commands).toBeGreaterThan(0);
  });

  /**
   * The reading until 2026-12 (plan `mail-abruf`, part 2): EXAMINE, every UID,
   * every unread UID, then the page by UID. The phone's client read it this
   * way, and `mail_list_envelopes` in `mail_imap.rs` the same, with the unread
   * count by sequence number.
   */
  async function legacyPage(conn: ImapConnection, offset: number, limit: number, beforeUid?: number): Promise<RawImapEnvelopePage> {
    await conn.examine("INBOX");
    const all = await conn.searchUids("ALL");
    const unseen = (await conn.searchUids("UNSEEN")).length;
    const desc = all.slice().sort((a, b) => b - a);
    const from = beforeUid ? desc.filter((u) => u < beforeUid) : desc.slice(offset);
    const messages = await conn.fetchEnvelopes(from.slice(0, limit));
    return { total: all.length, unseen, messages: messages.sort((a, b) => b.uid - a.uid), ended: from.length <= limit };
  }

  it.each(SIZES)("old way against new, %i messages: first page, the same again, the next page", async (size) => {
    expect.hasAssertions();
    const ways = { old: legacyPage, new: (conn: ImapConnection, offset: number, limit: number, beforeUid?: number) => pageEnvelopes(conn, "INBOX", offset, limit, beforeUid) };
    const cost: Record<string, Record<string, ReturnType<typeof snapshot>>> = {};
    for (const [name, read] of Object.entries(ways)) {
      const s = new FakeImapServer();
      s.addBox("INBOX", size, { unseenEvery: 7, gapEvery: 3 });
      setMailSocket(s.bridge());
      const conn = await ImapConnection.connect(creds);
      s.resetCounters();
      const first = await read(conn, 0, 30);
      const open = snapshot(s.counters);
      s.resetCounters();
      await read(conn, 0, 30);
      const again = snapshot(s.counters);
      s.resetCounters();
      await read(conn, 30, 30, first.messages[29].uid);
      cost[name] = { open, again, more: snapshot(s.counters) };
    }
    const ms = (c: ReturnType<typeof snapshot>) => ({ phone: modelMs(c as FakeImapCounters, LINK.mobile), desktop: modelMs(c as FakeImapCounters, LINK.desktop) });
    report.push({
      path: "old-vs-new",
      size,
      ...Object.fromEntries(
        Object.entries(cost).map(([name, c]) => [name, Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { commands: v.commands, bytesToClient: v.bytesToClient, bridgeReads: v.bridgeReads, ms: ms(v), log: v.log.map((l) => l.slice(0, 40)) }]))]),
      ),
    });
    // One command fewer for a page from the top, no more for a later one, and
    // no list of every UID: what still grows with the mailbox is the unread
    // count (SEARCH UNSEEN names every unread message; here one in seven).
    expect(cost.new.again.commands).toBe(cost.old.again.commands - 1);
    expect(cost.new.more.commands).toBeLessThanOrEqual(cost.old.more.commands);
    expect(cost.new.again.bytesToClient).toBeLessThan(cost.old.again.bytesToClient);
    const unreadList = Math.ceil(size / 7) * (String(size).length + 1);
    expect(cost.new.again.bytesToClient).toBeLessThan(45_000 + unreadList);
    expect(cost.new.more.bytesToClient).toBeLessThan(46_000 + unreadList);
    if (size >= 5_000) expect(cost.new.more.bytesToClient).toBeLessThan(cost.old.more.bytesToClient);
  });
});
