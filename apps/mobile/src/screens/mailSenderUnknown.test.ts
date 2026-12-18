import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { senderOrUnknown } from "@plainva/ui/mail";

/**
 * A mail without a visible sender shows `mail.unknownSender` in the phone's list rows and in the reader's head, as on
 * the desktop. The list used `||`, which let a sender of blanks stand as an empty line; both now share one rule.
 */
const here = dirname(fileURLToPath(import.meta.url));
const source = (file: string) => readFileSync(join(here, file), "utf8");

describe("the phone shows an empty sender as unknown", () => {
  it("an empty or blank sender is unknown; any visible one stays as it is", () => {
    for (const empty of ["", "  ", null, undefined]) expect(senderOrUnknown(empty, "Unknown sender")).toBe("Unknown sender");
    expect(senderOrUnknown("Dana <d@example.org>", "Unknown sender")).toBe("Dana <d@example.org>");
  });

  it("the reader's head goes through the rule", () => {
    expect(source("MailMessageScreen.tsx")).toContain('<p className="m-mailmeta-from">{senderOrUnknown(message.from, t("mail.unknownSender"))}</p>');
  });

  it("every list row goes through the rule", () => {
    const list = source("MailListScreen.tsx");
    expect(list.match(/<span className="m-mailrow-from">\{senderOrUnknown\((latest|m)\.from, t\("mail\.unknownSender"\)\)\}<\/span>/g)).toHaveLength(3);
    expect(list).not.toMatch(/className="m-mailrow-from">\{(latest|m)\.from \|\|/);
  });
});
