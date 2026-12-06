import { checkWebUrl, webAddressesIn } from "@plainva/core/ai";
import { mailBodyView } from "../mail/messageText";
import { EngineBudgetError } from "../mail/engineShared";
import { textsAsShown } from "./fieldsInEngine";
import { reportBackground } from "../services/backgroundErrors";

/**
 * A stranger's text as a reader in quarantine takes it (plan KI-Harness
 * P4-4): the body of a mail, the description of an appointment. What the user
 * sees is what is read — HTML as a reader would take a page down, without
 * what the markup hides; plain text as it stands — together with the
 * addresses it names, in the form a report's links are checked against.
 */

export interface ReadableBody {
  text: string;
  links: { text: string; url: string }[];
  /** The text is the beginning of something longer. */
  truncated: boolean;
  /** Plainva's own finding instead of the content (B7, review B7-8, S-3): `text` is then the fixed sentence for the model. */
  finding?: "too_long_to_check" | "check_failed" | "unreadable";
}

const LINKS_MAX = 60;

/** The addresses a plain text names: public https ones, each once. */
function linksIn(text: string): { text: string; url: string }[] {
  const links: { text: string; url: string }[] = [];
  for (const address of webAddressesIn(text)) {
    if (links.length >= LINKS_MAX) break;
    const checked = checkWebUrl(address);
    if (checked.ok && !links.some((link) => link.url === checked.target.url)) links.push({ text: "", url: checked.target.url });
  }
  return links;
}

/** The links of a shown body that a report may name: public https ones, each once. A relative
 * link leads nowhere in a mail (the base is no place), and the address check drops it. */
function checkedLinks(shown: readonly { text: string; href: string }[]): { text: string; url: string }[] {
  const links: { text: string; url: string }[] = [];
  for (const link of shown) {
    if (links.length >= LINKS_MAX) break;
    if (link.href.startsWith("#")) continue;
    let absolute: string;
    try {
      absolute = new URL(link.href, "https://mail.invalid/").href;
    } catch {
      continue;
    }
    const checked = checkWebUrl(absolute);
    if (checked.ok && !links.some((known) => known.url === checked.target.url)) links.push({ text: link.text, url: checked.target.url });
  }
  return links;
}

function cut(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  // End at a paragraph where one is near, so the reader does not take half a sentence for a whole one.
  const at = text.lastIndexOf("\n\n", max);
  return { text: text.slice(0, at > max * 0.8 ? at : max).trimEnd(), truncated: true };
}

/** Markup, as far as a first look can tell: a tag that opens and one that closes, or a line break element. */
export function looksLikeHtml(text: string): boolean {
  return /<\/(p|div|span|a|b|i|u|ul|ol|li|table|tr|td|body|html|h[1-6]|strong|em|font)\s*>|<br\s*\/?>/i.test(text);
}

/** What the assistant reads of a body the readers could not make safe and do not show (`mailBodyView`). */
export const UNREADABLE_BODY = "[Plainva could not display this message safely and shows none of its content.]";

/**
 * What the assistant reads of a message too long to check in time which of its words the reader shows (B7, review
 * M4): nothing beyond the lines above it. The message is not unsafe; the person reads it in the mail reader.
 */
export const TOO_LONG_TO_CHECK_BODY = "[This message is too long for Plainva to check in time which of its words the reader shows, so nothing of it is given here beyond the lines above. The person can read it in the mail reader.]";

/**
 * What the assistant reads of a message whose check failed (review B7-13, rule 4; review B7-14, rule 7): the check
 * broke, nothing is known about the message. Nothing of it is given beyond the lines above — the head as the list shows
 * it where that part of the check held, else the date and the account alone; the person reads it in the mail reader,
 * and the failure goes into the diagnostics.
 */
export const CHECK_FAILED_BODY = "[Plainva's check of which words of this message the reader shows failed, so nothing of it is given here beyond the lines above. This says nothing about the message itself; the person can read it in the mail reader.]";

/** A failure of the check (review B7-14, rule 7): too long to check in time, or broken — then reported. One answer wherever it breaks. */
export function checkFailure(error: unknown): { finding: "too_long_to_check" | "check_failed"; text: string } {
  if (error instanceof EngineBudgetError) return { finding: "too_long_to_check", text: TOO_LONG_TO_CHECK_BODY };
  reportBackground("ai:mail-check", error);
  return { finding: "check_failed", text: CHECK_FAILED_BODY };
}

/**
 * `readableBody`, with what the reader shows judged by the engine of this device too (plan Umsetzung 0.9.x, B7;
 * F23): words that only the place of other boxes hides — run out of their box and painted over, or off the frame's
 * edge — are not read, nor words that do not stand on screen in reading order. The plain text is judged the same way
 * (review B7-14, rule 4: `fieldsInEngine.ts`). What the assistant reads of a mail's body comes from here.
 */
export async function readableBodyInEngine(input: { html?: string | null; text?: string | null }, max: number, widths?: readonly number[], signal?: AbortSignal): Promise<ReadableBody> {
  // Stopped before it began (B7, review B7-8, M-2): nothing is read.
  signal?.throwIfAborted();
  try {
    const view = mailBodyView({ html: input.html ?? null, text: input.text ?? null });
    if (view?.unreadable) return readableBody(input, max);
    if (!view) {
      const plain = input.text ?? "";
      const [text] = await textsAsShown([{ text: plain, lines: true }], max, widths, signal);
      const body = cut(text!, max);
      return { text: body.text, links: linksIn(body.text), truncated: body.truncated || plain.length > max };
    }
    const shown = await view.engineDocument(widths, signal);
    const body = cut(shown.text.trim(), max);
    return { text: body.text, links: checkedLinks(shown.links), truncated: body.truncated };
  } catch (error) {
    // Stopped by the person (B7): nothing is read, and the stop goes on to the run.
    if (signal?.aborted) throw error;
    // The engine could not say what the reader shows (B7, review): nothing of it is read — never the walk's reading in
    // its stead. A mail too long to check in time is said as that; a check that broke — anywhere, before the measurement
    // or in it (review B7-14, rule 7) — is said as a failure of the check, not as a finding about the mail, and is
    // reported (review B7-13, rule 4).
    const failed = checkFailure(error);
    return { text: failed.text, links: [], truncated: false, finding: failed.finding };
  }
}

export function readableBody(input: { html?: string | null; text?: string | null }, max: number): ReadableBody {
  // The part the reader shows: an HTML part that shows nothing leaves the text part (`mailBodyView`).
  const view = mailBodyView({ html: input.html ?? null, text: input.text ?? null });
  if (view?.unreadable) return { text: UNREADABLE_BODY, links: [], truncated: false, finding: "unreadable" };
  if (view) {
    // Read as the mail reader shows it — the same way as a quote or a filed
    // note, off the tree the reader is given (finding 2026-11-16), in the one
    // pass the reader made of it —, never on a way of its own from the raw markup.
    const shown = view.document();
    const body = cut(shown.text.trim(), max);
    return { text: body.text, links: checkedLinks(shown.links), truncated: body.truncated };
  }
  const body = cut((input.text ?? "").replace(/\r\n?/g, "\n").trim(), max);
  return { text: body.text, links: linksIn(body.text), truncated: body.truncated };
}
