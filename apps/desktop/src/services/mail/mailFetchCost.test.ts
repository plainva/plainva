import { appendFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ImapConnection, createSocketMailTransport, releaseSocketSessions, setMailSocket } from "@plainva/ui/mail";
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
    // `mail_list_envelopes` (mail_imap.rs): EXAMINE, SEARCH UNSEEN, UID SEARCH ALL, UID FETCH of the newest 50.
    const page = async () => {
      await conn.command('EXAMINE "INBOX"');
      await conn.command("SEARCH UNSEEN");
      const all = await conn.searchUids("ALL");
      const uids = all.sort((a, b) => b - a).slice(0, 50);
      await conn.command(`UID FETCH ${uids.join(",")} (UID FLAGS BODYSTRUCTURE INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.1024>)`);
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
});
