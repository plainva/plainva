import { describe, expect, it } from "vitest";
import { headerAddresses } from "@plainva/ui/mail";

/**
 * The phone shows an address header (sender, To) as written, its encoded words decoded (`headerAddresses`). The
 * desktop shows the same text where its parser reads no mailbox though the header has words
 * (`an_address_header_the_parser_reads_no_mailbox_of_is_shown_as_written` in `mail_imap.rs`): the same headers and
 * texts stand there, so a header reads alike in both shells, and the assistant reads what each screen shows.
 */
const CASES: ReadonlyArray<readonly [string, string]> = [
  ["undisclosed-recipients:;", "undisclosed-recipients:;"],
  ["Kein Empfänger", "Kein Empfänger"],
  ["=?utf-8?q?Gr=C3=BC=C3=9Fe?= :;", "Grüße :;"],
  ["", ""],
  ["   ", ""],
  ["Dana <d\u0001@example.org>", "Dana <d\u0001@example.org>"],
  ["Anna Beispiel <anna@example.org>", "Anna Beispiel <anna@example.org>"],
];

describe("an address header on the phone, as the desktop shows it", () => {
  for (const [written, shown] of CASES) {
    it(JSON.stringify(written), () => {
      expect(headerAddresses(written)).toBe(shown);
    });
  }

  it("a missing header shows nothing", () => {
    expect(headerAddresses(undefined)).toBe("");
  });
});
