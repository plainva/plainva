import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { participantsOrUnknown, senderOrUnknown } from "@plainva/ui/mail";

/**
 * A mail without a visible sender shows `mail.unknownSender` in the phone's list rows and in the reader's head, as on
 * the desktop. The list used `||`, which let a sender of blanks stand as an empty line; both now share one rule.
 */
const here = dirname(fileURLToPath(import.meta.url));
const UNKNOWN = "Unknown sender";
const source = (file: string) => readFileSync(join(here, file), "utf8");

describe("the phone shows an empty sender as unknown", () => {
  it("an empty or blank sender is unknown; any visible one stays as it is", () => {
    for (const empty of ["", "  ", null, undefined]) expect(senderOrUnknown(empty, "Unknown sender")).toBe("Unknown sender");
    expect(senderOrUnknown("Dana <d@example.org>", "Unknown sender")).toBe("Dana <d@example.org>");
  });

  it("a sender only of invisible characters (U+200B, a control character) is unknown too", () => {
    for (const empty of ["\u200b", "\u0001", " \u200b\u00a0", "\u2060", "\u3164", "\u115f\u1160", "\uffa0"]) expect(senderOrUnknown(empty, UNKNOWN)).toBe(UNKNOWN);
    expect(senderOrUnknown("\u200bDana", UNKNOWN)).toBe("\u200bDana");
  });

  it("a folded conversation whose mails have no sender shows unknown, not an empty line", () => {
    expect(participantsOrUnknown([], UNKNOWN)).toBe(UNKNOWN);
    expect(participantsOrUnknown(["", "\u200b"], UNKNOWN)).toBe(UNKNOWN);
    expect(participantsOrUnknown(["Dana", "", "Max"], UNKNOWN)).toBe("Dana, Max");
  });

  it("the reader's head goes through the rule", () => {
    expect(source("MailMessageScreen.tsx")).toContain('<p className="m-mailmeta-from">{senderOrUnknown(message.from, t("mail.unknownSender"))}</p>');
  });

  it("the reply buttons put only a readable address into the recipient field", () => {
    const reader = source("MailMessageScreen.tsx");
    expect(reader).toContain("onReply(replyDraft(replyRecipient(senderMailboxes(message))))");
    expect(reader).toContain("onReply(replyDraft(replyAllRecipients(message,");
    expect(reader).not.toContain("replyDraft(message.from)");
  });

  it("every list row goes through the rule", () => {
    const list = source("MailListScreen.tsx");
    expect(list.match(/<span className="m-mailrow-from">\{senderOrUnknown\((latest|m)\.from, t\("mail\.unknownSender"\)\)\}<\/span>/g)).toHaveLength(3);
    expect(list).not.toMatch(/className="m-mailrow-from">\{(latest|m)\.from \|\|/);
    expect(list).toContain('<span className="m-mailrow-from">{participantsOrUnknown(row.participants, t("mail.unknownSender"))}</span>');
  });
});
