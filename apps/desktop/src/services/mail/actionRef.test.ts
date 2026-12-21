import { describe, expect, it, vi } from "vitest";
import { actionRef, MAIL_MAILBOX_CHANGED, mailRef, otherEpoch, pickOf, pickRows, pickedRow, rowAt, sameMessage, unifiedId, type ActionRow, type MailAccountConfig } from "@plainva/ui/mail";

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

describe("proof by date, sender and subject", () => {
  it("proves nothing for two messages without any of them (review round 1, F4)", async () => {
    // What a message without these header lines reads as, in the copy and fresh alike.
    const bare = row({ messageId: undefined, dateTs: 0, from: "", subject: "" });
    expect(sameMessage(bare, { ...bare })).toBe(false);
    const reread = vi.fn(async () => ({ ...bare, uidValidity: 43 }));
    await expect(actionRef("v", imap, "INBOX", "7", bare, reread)).rejects.toThrow(MAIL_MAILBOX_CHANGED);
  });

  it("still proves by any one field there is", () => {
    for (const only of [{ dateTs: 5 }, { from: "Ada <ada@example.com>" }, { subject: "Hello" }]) {
      const one = row({ messageId: undefined, dateTs: 0, from: "", subject: "", ...only });
      expect(sameMessage(one, { ...one })).toBe(true);
    }
  });
});

describe("the row an action acts at (review rounds 1 and 2)", () => {
  const A = { id: "a1|INBOX|2", ...row({ subject: "Offer A", messageId: "a@x", uidValidity: 42 }) };
  const B = { id: "a1|INBOX|2", ...row({ subject: "Other", messageId: "b@x", uidValidity: 43 }) };

  it("takes the row of the list on screen", () => {
    expect(rowAt(A.id, [A])).toEqual({ kind: "row", row: A });
    expect(rowAt(B.id, [B])).toEqual({ kind: "row", row: B });
  });

  it("acts at the open message's epoch where the list on screen holds no row", () => {
    const open = { address: A.id, row: A };
    expect(rowAt(A.id, [], open)).toEqual({ kind: "row", row: open.row });
    expect(rowAt(A.id, [])).toEqual({ kind: "none" });
  });

  it("refuses where the open message and the row on screen name two epochs", () => {
    expect(rowAt(A.id, [B], { address: A.id, row: A })).toEqual({ kind: "conflict" });
    // Another address open is not this one's business.
    expect(rowAt(A.id, [A], { address: "a1|INBOX|3", row: B })).toEqual({ kind: "row", row: A });
  });

  it("opens without the open message: the one on screen is the one being left (`withOpen: false`)", () => {
    // Conflict at opening only where the list itself names two epochs.
    expect(rowAt(A.id, [A, B])).toEqual({ kind: "conflict" });
    expect(rowAt(A.id, [B])).toEqual({ kind: "row", row: B });
  });

  it("compares a missing epoch like any other: a copy without one beside a read with one is two", () => {
    const copy = { ...A, uidValidity: undefined };
    expect(rowAt(A.id, [copy, A])).toEqual({ kind: "conflict" });
    expect(rowAt(A.id, [copy])).toEqual({ kind: "row", row: copy });
  });

  // H3: a hit ticked at epoch 42, the folder renumbered, the hit gone from the
  // screen; the row now on screen at that address is another message.
  it("never acts at the epoch of another row than the one picked", () => {
    expect(rowAt(A.id, [B], undefined, { row: A })).toEqual({ kind: "conflict" });
    expect(rowAt(A.id, [A], undefined, { row: A })).toEqual({ kind: "row", row: A });
    expect(rowAt(A.id, [A], undefined, null)).toEqual({ kind: "conflict" });
    // Open message and pick must agree too.
    expect(rowAt(A.id, [], { address: A.id, row: B }, { row: A })).toEqual({ kind: "conflict" });
  });

  // Review round 3: a row picked in the folder, then a search that does not
  // show it, acts as in 0.9.3 — at its own address and epoch, never refused
  // for not being on screen. A renumbering since makes the server refuse it.
  it("acts at the picked row where the list on screen does not show its address now", () => {
    expect(rowAt(A.id, [], undefined, { row: A })).toEqual({ kind: "row", row: A });
    const other = { ...B, id: "a1|INBOX|9" };
    expect(rowAt(A.id, [other], undefined, { row: A })).toEqual({ kind: "row", row: A });
    expect(pickedRow(A.id, [other], { row: A })).toBe(A);
    expect(pickedRow(A.id, [A], { row: { ...A } })).toBe(A);
    expect(pickedRow(A.id, [B], { row: A })).toBeUndefined();
    expect(pickedRow(A.id, [], null)).toBeUndefined();
    expect(pickedRow(A.id, [], undefined)).toBeUndefined();
  });
});

describe("picks: an address with the epoch it was picked under (review round 2, H3/H4, B4)", () => {
  const A = { id: "a1|INBOX|5", ...row({ messageId: "a@x", uidValidity: 1 }) };
  const B = { id: "a1|INBOX|5", ...row({ messageId: "b@x", uidValidity: 2 }) };

  it("records a new pick from the list on screen and keeps an old one across a change of list", () => {
    const first = pickRows(new Map(), [A.id], [A]);
    expect(first.get(A.id)).toEqual({ row: A });
    // The folder read anew under epoch 2: the pick does not move along to B.
    expect(pickRows(first, [A.id], [B]).get(A.id)).toEqual({ row: A });
    expect(pickRows(first, [], [B]).size).toBe(0);
    expect(pickOf("a1|INBOX|9", [A])).toBeNull();
  });

  it("names the rows of a folder read under another epoch, and only those", () => {
    const stale = otherEpoch({ accountId: "a1", mailbox: "INBOX" }, [{ uidValidity: undefined }, { uidValidity: 2 }])!;
    const at = (accountId: string, mailbox: string) => unifiedId({ accountId, mailbox, uid: "5" });
    expect(stale(at("a1", "INBOX"), 1)).toBe(true);
    expect(stale(at("a1", "INBOX"), undefined)).toBe(true);
    expect(stale(at("a1", "INBOX"), 2)).toBe(false);
    expect(stale(at("a1", "Archive"), 1)).toBe(false);
    expect(stale(at("a2", "INBOX"), 1)).toBe(false);
    expect(stale("5", 1)).toBe(false);
    expect(otherEpoch({ accountId: "a1", mailbox: "INBOX" }, [{ uidValidity: undefined }])).toBeNull();
  });
});
