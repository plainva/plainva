import { stripInvisible } from "@plainva/core/ai";
import { mailHandle, mailToolOutcome, vaultMailSource } from "@plainva/ui/ai";
import { fieldModelRead, fieldWordsRead, type FieldWordRead } from "./fieldJudge";
import { personOrder, wordReadRightToLeft } from "./personReading";

/**
 * The probe of `mailFieldsOrder.spec.ts`, loaded into the running desktop app: what the assistant reads of a message —
 * its two mail tools of this checkout, on the same mail client the app's screen reads through, as the model gets it
 * (the fence removes every format character) —, and the judge's view of a field on screen.
 */
export interface MailFieldsProbeWindow extends Window {
  mailFieldsProbe: {
    /** What both tools hand the model of message `uid`, as the model gets it: `read_mail`, and its row of `search_mail`. */
    assistant(uid: number): Promise<{ read: string; row: string }>;
    /** The words of `raw` as a person and the assistant part them: at white space and angle brackets, no format character. */
    words(raw: string): string[];
    /** The words of the element `selector` (the `nth` of them) as a person reads them. */
    /** `mayShorten`: the field is a list row, which cuts its line (see `fieldWordsRead`). */
    judge(selector: string, nth: number, words: string[], mayShorten: boolean): FieldWordRead[];
    /** The same words in the model of the field the measurement lays out. */
    model(selector: string, nth: number, raw: string, lines: boolean, words: string[]): FieldWordRead[];
  };
}

const page = window as unknown as MailFieldsProbeWindow & { __personReading: unknown; __fieldWordsRead: typeof fieldWordsRead };
page.__personReading = { personOrder, wordReadRightToLeft };
page.__fieldWordsRead = fieldWordsRead;
const element = (selector: string, nth: number) => {
  const found = document.querySelectorAll(selector)[nth];
  if (!found) throw new Error(`no ${selector} #${nth} on screen`);
  return found;
};
page.mailFieldsProbe = {
  async assistant(uid) {
    const source = vaultMailSource("/test-vault", () => null);
    // The model reads a message by the handle its row of `search_mail` gave, which carries the epoch the UID was
    // listed under (plan `mail-einzelaktion-epoche`): a handle without it is never asked of the network.
    const search = await mailToolOutcome(source, { name: "search_mail" } as never, { limit: 50 });
    const prefix = `(message "${mailHandle({ id: "m1" }, "INBOX", String(uid))}`;
    const row = (search?.content ?? "").split("\n").find((line) => line.includes(`${prefix}"`) || line.includes(`${prefix}/`)) ?? "";
    const handle = /\(message "([^"]+)"\)/.exec(row)?.[1];
    if (!handle) throw new Error(`search_mail lists no row for message ${uid}`);
    const read = await mailToolOutcome(source, { name: "read_mail" } as never, { message: handle });
    return { read: stripInvisible([read?.content ?? "", read?.quarantine?.text ?? "", read?.note ?? ""].join("\n")).text, row: stripInvisible(row).text };
  },
  // Split where a head puts an address in angle brackets; a list's comma and a sentence's end are no part of a word.
  words: (raw) => stripInvisible(raw).text.split(/[\s<>]+/).map((word) => word.replace(/^[,;]+|[,;:.!]+$/g, "")).filter(Boolean),
  judge: (selector, nth, words, mayShorten) => fieldWordsRead(element(selector, nth), words, mayShorten),
  model: (selector, nth, raw, lines, words) => fieldModelRead(element(selector, nth), raw, lines, words),
};
