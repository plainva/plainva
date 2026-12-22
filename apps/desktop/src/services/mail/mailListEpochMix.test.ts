import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAIL_MAILBOX_CHANGED, actionRef, createSocketMailTransport, releaseSocketSessions, setMailSocket, type ActionRow, type MailAccountConfig } from "@plainva/ui/mail";
import { creds, playedServer } from "./test-singleActionServer";

/**
 * A list on screen can hold rows of a mailbox's old numbering (review of the
 * mail fetch follow-up, round 3, B-2 and B-3): a read again that fails after
 * a new UIDVALIDITY leaves the old list standing, and "Load more" after a
 * renumbering hangs rows of the new epoch under those of the old. Each row
 * acts at its own epoch, so an action on a row of the old numbering is
 * refused and touches nothing, and one on a row of the new numbering goes.
 */

const imap = { id: "a1", kind: "imap", label: "Mail", host: "imap.example.com", port: 993, user: "me@example.com" } as MailAccountConfig;
const row = (uidValidity: number): ActionRow => ({ dateTs: 1000, from: "Ada <ada@example.com>", subject: "Hello", messageId: "u@x", uidValidity });
const noReread = async () => {
  throw new Error("a row with its epoch is not read again");
};

describe("a list holding rows of a mailbox's old numbering", () => {
  beforeEach(async () => {
    await releaseSocketSessions();
  });
  afterEach(async () => {
    await releaseSocketSessions();
    setMailSocket(null);
  });

  /** One played connection per action, as the server would answer after a renumbering to 43. */
  const at43 = async () => {
    await releaseSocketSessions();
    const server = playedServer(43);
    setMailSocket(server.socket);
    return { server, transport: createSocketMailTransport() };
  };

  it("refuses every action on a list the failed read again left at the old epoch (B-2)", async () => {
    expect.hasAssertions();
    for (const uid of ["7", "8"]) {
      const ref = await actionRef("v", imap, "INBOX", uid, row(42), noReread);
      for (const action of ["setSeen", "deleteMessage"] as const) {
        const { server, transport } = await at43();
        const args = { mailbox: "INBOX", uid: Number(ref.id), uidValidity: ref.uidValidity };
        const done = action === "setSeen" ? transport.setSeen(creds, { ...args, seen: true }) : transport.deleteMessage(creds, args);
        await expect(done, `${action} ${uid}`).rejects.toThrow(MAIL_MAILBOX_CHANGED);
        expect(server.log.filter((command) => /^UID /i.test(command)), `${action} ${uid}`).toEqual([]);
        expect([...server.held], `${action} ${uid}`).toEqual([7, 8]);
      }
    }
  });

  it("acts on the row of the new numbering and refuses the one of the old, in one list (B-3)", async () => {
    expect.hasAssertions();
    const old = await actionRef("v", imap, "INBOX", "7", row(42), noReread);
    const fresh = await actionRef("v", imap, "INBOX", "8", row(43), noReread);
    const first = await at43();
    await expect(first.transport.deleteMessage(creds, { mailbox: "INBOX", uid: Number(old.id), uidValidity: old.uidValidity })).rejects.toThrow(MAIL_MAILBOX_CHANGED);
    expect([...first.server.held]).toEqual([7, 8]);
    const second = await at43();
    await second.transport.deleteMessage(creds, { mailbox: "INBOX", uid: Number(fresh.id), uidValidity: fresh.uidValidity });
    expect([...second.server.held]).toEqual([7]);
  });
});
