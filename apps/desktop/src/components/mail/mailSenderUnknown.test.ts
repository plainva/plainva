import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { senderOrUnknown } from "@plainva/ui/mail";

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

  it("the list rows (thread, message in a thread, flat row) and the reader's name go through the rule", () => {
    const source = view();
    for (const field of ["latest.from", "m.from", "e.from"]) {
      expect(source).toContain(`<span className="pv-mail-from">{senderOrUnknown(fromName(${field}), t("mail.unknownSender"))}</span>`);
    }
    expect(source).toContain('<div className="pv-mail-who-name">{senderOrUnknown(fromName(message.from), t("mail.unknownSender"))}</div>');
    // No sender name reaches the screen around the rule.
    expect(source).not.toMatch(/className="pv-mail-(from|who-name)">\{fromName\(/);
  });

  it("the avatar keeps its question mark: it is drawn from the sender as written, not from the words standing in", () => {
    expect(view()).toContain("{avatarInitial(fromName(message.from))}");
    expect(view()).toMatch(/function avatarInitial\(name: string\): string \{\n\s+const c = name\.trim\(\)\[0\];\n\s+return c \? c\.toUpperCase\(\) : "\?";/);
  });
});
