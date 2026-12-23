import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeWords, headerMailboxes, parseMessage } from "@plainva/ui/mail";

/**
 * The To and Subject lines the desktop sends (`sentSubjectForms.json`, written and checked by `mail_smtp.rs`): the
 * phone's parser reads every subject and the display name back as they were written, so a mail one shell sends reads
 * the same in the other.
 */
const TABLE = JSON.parse(readFileSync(join(__dirname, "../../../../../packages/ui/src/mail/sentSubjectForms.json"), "utf8")) as {
  cases: { id: string; subject: string; head: string }[];
};

describe("what the desktop sends, read by the phone's parser", () => {
  it("reads every subject and the display name of the table back as written", () => {
    expect(TABLE.cases.length).toBe(6);
    for (const c of TABLE.cases) {
      const message = parseMessage(c.head + "\r\nx\r\n");
      expect(decodeWords(message.headers.get("subject") ?? ""), c.id).toBe(c.subject);
      expect(headerMailboxes(message.headers.get("to")), c.id).toEqual([{ name: "Jörg Müller", address: "joerg@example.org" }]);
    }
  });
});
