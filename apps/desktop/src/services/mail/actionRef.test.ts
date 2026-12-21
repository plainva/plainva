import { describe, expect, it, vi } from "vitest";
import { actionRef, MAIL_MAILBOX_CHANGED, mailRef, sameMessage, type ActionRow, type MailAccountConfig } from "@plainva/ui/mail";

/**
 * The reference an action on one message takes (plan
 * `mail-einzelaktion-epoche`): the epoch of the row it acts on, or — for a row
 * cached before the epoch was kept — the one a fresh read proves.
 */

const imap = { id: "a1", kind: "imap", label: "Mail", host: "imap.example.com", port: 993, user: "me@example.com" } as MailAccountConfig;
const graph = { ...imap, id: "m1", kind: "microsoft" } as MailAccountConfig;

const row = (over: Partial<ActionRow> = {}): ActionRow => ({ dateTs: 1000, from: "Ada <ada@example.com>", subject: "Hello", messageId: "u@x", ...over });

describe("the reference an action takes", () => {
  it("acts at the row's epoch without asking the network, 0 included", async () => {
    const reread = vi.fn(async () => row({ uidValidity: 99 }));
    expect(await actionRef("v", imap, "INBOX", "7", row({ uidValidity: 42 }), reread)).toEqual({ id: "7", uidValidity: 42 });
    expect(await actionRef("v", imap, "INBOX", "7", row({ uidValidity: 0 }), reread)).toEqual({ id: "7", uidValidity: 0 });
    expect(reread).not.toHaveBeenCalled();
  });

  it("refuses a message the screen holds no row for", async () => {
    const reread = vi.fn(async () => row({ uidValidity: 42 }));
    await expect(actionRef("v", imap, "INBOX", "7", undefined, reread)).rejects.toThrow(MAIL_MAILBOX_CHANGED);
    expect(reread).not.toHaveBeenCalled();
  });

  it("reads an old row fresh and acts only where the same Message-ID proves the same message", async () => {
    const old = row();
    expect(await actionRef("v", imap, "INBOX", "7", old, async () => row({ uidValidity: 43 }))).toEqual({ id: "7", uidValidity: 43 });
    // Same number, another message: renumbered since the copy was cached.
    await expect(actionRef("v", imap, "INBOX", "7", old, async () => row({ uidValidity: 43, messageId: "other@x" }))).rejects.toThrow(MAIL_MAILBOX_CHANGED);
    // Gone from the newest page, or listed fresh without an epoch.
    await expect(actionRef("v", imap, "INBOX", "7", old, async () => undefined)).rejects.toThrow(MAIL_MAILBOX_CHANGED);
    await expect(actionRef("v", imap, "INBOX", "7", old, async () => row())).rejects.toThrow(MAIL_MAILBOX_CHANGED);
  });

  it("proves a row without a Message-ID by its date, sender and subject together", async () => {
    const old = row({ messageId: undefined });
    expect(await actionRef("v", imap, "INBOX", "7", old, async () => row({ messageId: undefined, uidValidity: 43 }))).toEqual({ id: "7", uidValidity: 43 });
    for (const changed of [{ dateTs: 1001 }, { from: "Bob <bob@example.com>" }, { subject: "Hello again" }]) {
      await expect(actionRef("v", imap, "INBOX", "7", old, async () => row({ messageId: undefined, uidValidity: 43, ...changed })), JSON.stringify(changed)).rejects.toThrow(MAIL_MAILBOX_CHANGED);
    }
    expect(sameMessage(row(), row({ messageId: undefined, subject: "x" }))).toBe(false);
  });

  it("fails as an action without a network always did when the fresh read fails", async () => {
    const offline = new Error("connect failed: offline");
    await expect(actionRef("v", imap, "INBOX", "7", row(), async () => { throw offline; })).rejects.toBe(offline);
  });

  it("never needs an epoch for Microsoft, whose ids do not move", async () => {
    const reread = vi.fn(async () => undefined);
    expect(await actionRef("v", graph, "Inbox", "AAMk", row(), reread)).toEqual({ id: "AAMk", uidValidity: 0 });
    expect(reread).not.toHaveBeenCalled();
    expect(mailRef(graph, "AAMk", undefined)).toEqual({ id: "AAMk", uidValidity: 0 });
    expect(mailRef(imap, "7", undefined)).toBeNull();
    expect(mailRef(imap, "7", 1.5)).toBeNull();
  });
});
