import { stripInvisible } from "@plainva/core/ai";
import { mailHandle, mailToolOutcome, vaultMailSource } from "@plainva/ui/ai";
import { fieldWordsSeen, type FieldWordSeen } from "./fieldJudge";

/**
 * The probe of `mailFieldsOrder.spec.ts`, loaded into the running desktop app: what the assistant reads of a message —
 * its two mail tools of this checkout, on the same mail client the app's screen reads through, as the model gets it
 * (the fence removes every format character) —, and the judge's view of a field on screen.
 */
export interface MailFieldsProbeWindow extends Window {
  mailFieldsProbe: {
    /** Everything both tools hand the model about the inbox and about message `uid`, as the model gets it. */
    assistant(uid: number): Promise<string>;
    /** The words of `raw` as the assistant reads them: no format character, split at white space and angle brackets. */
    words(raw: string): string[];
    /** The words of the element `selector` (the `nth` of them) as a person reads them. */
    judge(selector: string, nth: number, words: string[]): FieldWordSeen[];
  };
}

(window as unknown as MailFieldsProbeWindow).mailFieldsProbe = {
  async assistant(uid) {
    const source = vaultMailSource("/test-vault", () => null);
    const read = await mailToolOutcome(source, { name: "read_mail" } as never, { message: mailHandle({ id: "m1" }, "INBOX", String(uid)) });
    const search = await mailToolOutcome(source, { name: "search_mail" } as never, { limit: 50 });
    return stripInvisible([read?.content ?? "", read?.quarantine?.text ?? "", read?.note ?? "", search?.content ?? ""].join("\n")).text;
  },
  // Split where a head puts an address in angle brackets, and a list's comma is no part of a word.
  words: (raw) => stripInvisible(raw).text.split(/[\s<>]+/).map((word) => word.replace(/^[,;]+|[,;]+$/g, "")).filter(Boolean),
  judge(selector, nth, words) {
    const element = document.querySelectorAll(selector)[nth];
    if (!element) throw new Error(`no ${selector} #${nth} on screen`);
    return fieldWordsSeen(element, words);
  },
};
