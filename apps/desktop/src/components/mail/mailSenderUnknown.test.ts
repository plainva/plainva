import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { participantsOrUnknown, senderOrUnknown } from "@plainva/ui/mail";

/**
 * A mail without a visible sender (an empty From header, or one the parser read as an empty mailbox) shows
 * `mail.unknownSender` in the desktop's list rows and in the reader's head, as the phone's list always did; the avatar
 * keeps its "?". Each place is pinned in the source, so the rule below is the text on screen.
 */
const here = dirname(fileURLToPath(import.meta.url));
const view = () => readFileSync(join(here, "MailView.tsx"), "utf8");
const UNKNOWN = "Unknown sender";

describe("the desktop shows an empty sender as unknown", () => {
  it("an empty or blank sender is unknown; any visible one stays as it is", () => {
    for (const empty of ["", " ", "\t \n", null, undefined]) expect(senderOrUnknown(empty, UNKNOWN)).toBe(UNKNOWN);
    for (const shown of ["Dana", " Dana ", "d@example.org", "?"]) expect(senderOrUnknown(shown, UNKNOWN)).toBe(shown);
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

  it("the list rows (thread, message in a thread, flat row) and the reader's name go through the rule", () => {
    const source = view();
    for (const field of ["latest.from", "m.from", "e.from"]) {
      expect(source).toContain(`<span className="pv-mail-from">{senderOrUnknown(fromName(${field}), t("mail.unknownSender"))}</span>`);
    }
    expect(source).toContain('<div className="pv-mail-who-name">{senderOrUnknown(fromName(message.from), t("mail.unknownSender"))}</div>');
    expect(source).toContain('<span className="pv-mail-from">{participantsOrUnknown(row.participants, t("mail.unknownSender"))}</span>');
    // No sender name reaches the screen around the rule.
    expect(source).not.toMatch(/className="pv-mail-(from|who-name)">\{fromName\(/);
  });

  it("the reply buttons put only a readable address into the recipient field", () => {
    expect(view()).toContain("to: replyAddress(replyTarget(message).mailboxes) });");
    expect(view()).toContain("to: replyAllRecipients(message,");
    expect(view()).not.toContain("to: fromAddr(");
  });

  it("the avatar keeps its question mark: it is drawn from the sender as written, not from the words standing in", () => {
    expect(view()).toContain("{avatarInitial(fromName(message.from))}");
    expect(view()).toMatch(/function avatarInitial\(name: string\): string \{\n\s+const c = name\.trim\(\)\[0\];\n\s+return c \? c\.toUpperCase\(\) : "\?";/);
  });
});
