import { describe, expect, it } from "vitest";
import type { MailAttachment } from "@plainva/ui/mail";
import type { MailDraft } from "../MailComposeScreen";
import { draftPath, mailRefPath, openedRow, parseDraft, parseMailRef, type MailRef } from "./mailNavRefs";

/**
 * A draft and a message cross the nav stack as the JSON in their entry's path
 * (finding 2026-10-09): what the writer puts in, the reader has to give back.
 *
 * The fixtures are typed `Required<…>` on purpose. A field added to `MailDraft`
 * or `MailRef` does not compile here until the fixture names it — and then the
 * round trip fails until the reader carries it. That is the step that was
 * missing when `attachments` joined the draft and the reader went on returning
 * four fields.
 */
const file: MailAttachment = { name: "Angebot.md", mime: "text/markdown; charset=utf-8", contentBase64: "IyBBbmdlYm90Cg==" };

const fullDraft: Required<MailDraft> = {
  accountId: "acc-1",
  to: "Ben Beispiel <ben@example.org>",
  subject: 'Angebot "Nord" — Stand 10/2026',
  body: "Hallo Ben,\n\nanbei das Angebot.\n\n> zitiert\n",
  // Cc, Bcc and the token of whoever waits to hear that the mail was sent: a
  // mail the assistant drafted (AI harness P5-6).
  cc: "Tom <tom@example.org>, anna@example.org",
  bcc: "me@example.org",
  doneToken: "compose-3",
  attachments: [file, { name: "Skizze.png", mime: "image/png", contentBase64: "iVBORw0KGgo=" }],
  // The message a forward was made from — a reference with the reader's list,
  // never the files themselves.
  forward: {
    accountId: "acc-2",
    mailbox: 'Projekte/"Nord" & Süd',
    messageId: "AAMkAD=/+7",
    uidValidity: 42,
    files: [
      { index: 2, name: "Übersicht.pdf", mime: "application/pdf", size: 412345 },
      { index: 3, name: "Begehung.mp4", mime: "video/mp4", size: 7654321 },
    ],
  },
  // A message the mail server refused, by the id it is held under — never the
  // message itself.
  refused: 3,
  // The address a reply note names (decision E6).
  from: "Anna <anna@example.org>",
};

// `proof` travels only where the epoch does not (its own test below).
const fullRef: Required<Omit<MailRef, "proof">> = {
  accountId: "acc-1",
  // A folder name may hold any character, which is why the path is JSON.
  mailbox: 'Projekte/"Nord" & Süd',
  messageId: "AAMkAD=/+7",
  flagged: true,
  seen: true,
  uidValidity: 42,
};

describe("a draft through the nav path", () => {
  it("comes back as it went in, every field", () => {
    expect(parseDraft(draftPath(fullDraft))).toEqual(fullDraft);
  });

  it("carries a note as a file — the hand-off that arrived empty", () => {
    const sent: MailDraft = { accountId: "", to: "", subject: "Angebot", body: "", attachments: [file] };
    expect(parseDraft(draftPath(sent)).attachments).toEqual([file]);
    // The same through a bare JSON.stringify: the reader does not depend on
    // who wrote the path.
    expect(parseDraft(JSON.stringify(sent)).attachments).toEqual([file]);
  });

  it("stays without files when it had none", () => {
    const plain: MailDraft = { accountId: "acc-1", to: "", subject: "", body: "" };
    expect(parseDraft(draftPath(plain))).toEqual(plain);
    expect("attachments" in parseDraft(draftPath(plain))).toBe(false);
    expect(parseDraft(draftPath({ ...plain, attachments: undefined }))).toEqual(plain);
    expect(parseDraft(draftPath({ ...plain, attachments: [] })).attachments).toEqual([]);
  });

  it("drops attachments that are not a list", () => {
    for (const attachments of ["Angebot.md", 7, true, null, { 0: file, length: 1 }]) {
      const draft = parseDraft(JSON.stringify({ accountId: "", to: "", subject: "", body: "", attachments }));
      expect(draft.attachments, JSON.stringify(attachments)).toBeUndefined();
    }
  });

  it("drops the entries that are not a file, and keeps the ones that are", () => {
    // The composer encodes and sends whatever it is handed, unseen — so a
    // half-formed entry must not reach it as if it were a file.
    const broken = [
      null,
      "Angebot.md",
      ["Angebot.md", "text/markdown", "IyBB"],
      { name: "Angebot.md", mime: "text/markdown" },
      { name: "Angebot.md", contentBase64: "IyBB" },
      { mime: "text/markdown", contentBase64: "IyBB" },
      { name: 7, mime: "text/markdown", contentBase64: "IyBB" },
      { name: "Angebot.md", mime: null, contentBase64: "IyBB" },
      { name: "Angebot.md", mime: "text/markdown", contentBase64: [35, 32] },
    ];
    const path = JSON.stringify({ accountId: "", to: "", subject: "", body: "", attachments: [...broken, file] });
    expect(parseDraft(path).attachments).toEqual([file]);
    expect(parseDraft(JSON.stringify({ attachments: broken })).attachments).toEqual([]);
  });

  it("carries Cc, Bcc and the done token only as text, and only where the draft names them (AI harness P5-6)", () => {
    // An ordinary draft has none of the three: the composer then behaves as it always did.
    expect(parseDraft(JSON.stringify({ accountId: "acc", to: "", subject: "", body: "", cc: "", bcc: "", doneToken: "" }))).toEqual({ accountId: "acc", to: "", subject: "", body: "" });
    // Anything but text in their place is not carried.
    expect(parseDraft(JSON.stringify({ to: "x@example.org", cc: ["y@example.org"], bcc: 7, doneToken: { id: 1 } }))).toEqual({ accountId: "", to: "x@example.org", subject: "", body: "" });
  });

  it("is total: a path that is no draft opens an empty one", () => {
    const empty = { accountId: "", to: "", subject: "", body: "" };
    for (const path of ["", "{not json", "null", "7", '"text"', "[]", "{}"]) expect(parseDraft(path), path).toEqual(empty);
  });

  it("carries the message a forward was made from as a reference, not as its files", () => {
    const forwarded: MailDraft = { accountId: "acc-1", to: "", subject: "Fwd: Angebot", body: "text", forward: fullDraft.forward };
    const path = draftPath(forwarded);
    expect(parseDraft(path).forward).toEqual(fullDraft.forward);
    // Names and sizes travel; bytes never do — a nav path is read on every
    // render, and megabytes do not belong in one.
    expect(path).not.toContain("contentBase64");
    // A Microsoft message has no epoch: the reference comes back without one.
    const noEpoch = { accountId: "acc-2", mailbox: "Posteingang", messageId: "AAMk=", files: fullDraft.forward.files };
    expect(parseDraft(draftPath({ ...forwarded, forward: noEpoch })).forward).toEqual(noEpoch);
  });

  it("opens a draft without a forward when the reference is not one", () => {
    // What arrives here decides which mailbox is asked for whose bytes: a
    // reference that is not well-formed is no reference, and a file in it that
    // is not well-formed is no file.
    const base = { accountId: "acc-1", to: "", subject: "Fwd", body: "" };
    for (const forward of [null, 7, "INBOX", [], {}, { accountId: "a", mailbox: "INBOX", messageId: "7" }, { accountId: "a", mailbox: "INBOX", messageId: "7", files: [] }, { accountId: "a", mailbox: "INBOX", messageId: "7", files: [{ index: "0", name: "x" }] }]) {
      const draft = parseDraft(JSON.stringify({ ...base, forward }));
      expect("forward" in draft, JSON.stringify(forward)).toBe(false);
      expect(draft).toEqual(base);
    }
    const mixed = { accountId: "a", mailbox: "INBOX", messageId: "7", files: [{ index: 1, name: "ok.pdf", mime: "application/pdf", size: 9, contentBase64: "AAAA" }, { index: -1, name: "bad", mime: "a/b", size: 1 }] };
    expect(parseDraft(JSON.stringify({ ...base, forward: mixed })).forward).toEqual({
      accountId: "a",
      mailbox: "INBOX",
      messageId: "7",
      files: [{ index: 1, name: "ok.pdf", mime: "application/pdf", size: 9 }],
    });
  });

  it("names a message that comes back unsent by its id, and takes nothing else for one", () => {
    const base = { accountId: "", to: "", subject: "", body: "" };
    expect(parseDraft(draftPath({ ...base, refused: 12 })).refused).toBe(12);
    // The id is looked up in memory: only a whole positive number is one.
    for (const refused of [0, -1, 1.5, "3", null, {}, [3], Number.NaN]) {
      expect("refused" in parseDraft(JSON.stringify({ ...base, refused })), JSON.stringify(refused)).toBe(false);
    }
  });
});

describe("a message through the nav path", () => {
  it("comes back as it went in, every field", () => {
    expect(parseMailRef(mailRefPath(fullRef))).toEqual(fullRef);
    const unread: MailRef = { ...fullRef, flagged: false, seen: false };
    expect(parseMailRef(mailRefPath(unread))).toEqual(unread);
  });

  it("still reads a path an older build stored", () => {
    // An open message comes back after a restart, so its path outlives the
    // build that wrote it: the short keys are the format, and a path from
    // before the read state travelled opens as unread, as it did then.
    expect(mailRefPath(fullRef)).toBe(JSON.stringify({ a: fullRef.accountId, m: fullRef.mailbox, id: fullRef.messageId, f: true, s: true, v: 42 }));
    expect(parseMailRef('{"a":"acc-1","m":"INBOX","id":"7","f":true}')).toEqual({ accountId: "acc-1", mailbox: "INBOX", messageId: "7", flagged: true, seen: false });
  });

  it("is total: a path that is no message yields empty values", () => {
    const empty = { accountId: "", mailbox: "", messageId: "", flagged: false, seen: false };
    for (const path of ["", "{not json", "null", "[]", "{}"]) expect(parseMailRef(path), path).toEqual(empty);
  });
});

describe("the epoch of a message through the nav path (plan mail-einzelaktion-epoche)", () => {
  const base = { accountId: "acc-1", mailbox: "INBOX", messageId: "7", flagged: false, seen: true };
  const shown = { id: "a1:INBOX:7", dateTs: 1000, from: "Ada <ada@example.com>", subject: "Hello", messageId: "u@x", seen: true, flagged: false, preview: "long words" };

  it("hands on the row's epoch, 0 included, and nothing else of the row", () => {
    expect(openedRow({ ...shown, uidValidity: 42 })).toEqual({ uidValidity: 42 });
    expect(parseMailRef(mailRefPath({ ...base, ...openedRow({ ...shown, uidValidity: 0 }) }))).toEqual({ ...base, uidValidity: 0 });
  });

  it("hands on what proves the message where the row knew no epoch", () => {
    const proof = { dateTs: 1000, from: "Ada <ada@example.com>", subject: "Hello", messageId: "u@x" };
    expect(openedRow(shown)).toEqual({ proof });
    expect(parseMailRef(mailRefPath({ ...base, ...openedRow(shown) }))).toEqual({ ...base, proof });
  });

  it("reads a path from before the epoch as neither, so the screen opens the folder's list", () => {
    const old = parseMailRef('{"a":"acc-1","m":"INBOX","id":"7","f":false,"s":true}');
    expect(old).not.toHaveProperty("uidValidity");
    expect(old).not.toHaveProperty("proof");
  });

  it("takes no epoch that is not one, and no half proof", () => {
    for (const v of [-1, 1.5, "42", null, {}]) {
      expect(parseMailRef(JSON.stringify({ a: "acc-1", m: "INBOX", id: "7", v })), JSON.stringify(v)).not.toHaveProperty("uidValidity");
    }
    for (const p of [{ dateTs: 1, from: "a" }, { dateTs: "1", from: "a", subject: "s" }, null, "x"]) {
      expect(parseMailRef(JSON.stringify({ a: "acc-1", m: "INBOX", id: "7", p })), JSON.stringify(p)).not.toHaveProperty("proof");
    }
  });
});
