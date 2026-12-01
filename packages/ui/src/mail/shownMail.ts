import { withoutDirectionSteering } from "@plainva/core";
import type { MailEnvelope, MailEnvelopePage, MailMessage } from "./types";

/**
 * A mail's text outside its HTML part as the app shows it AND the assistant reads it (plan Umsetzung 0.9.x, B7; review
 * B7-13, S-3, the maintainer's decision of 2026-12-01: "read as on screen or not at all" holds for the whole message).
 *
 * The subject, the sender and recipients, the opening words of a list row, the names of the files and the plain text
 * leave the mail client only through here, on both shells' screens and to the assistant's two tools alike — every
 * reader of `mailClient.ts` and of the offline copy (`mailCache.ts`) returns what these give. They come without a
 * character that steers direction (`withoutDirectionSteering`): what remains is drawn in the plain order of the
 * Unicode Bidirectional Algorithm, which is the order the assistant reads it in. The way is the same on both sides, so
 * neither can show or read a text the other does not.
 *
 * The HTML part is not touched: what the reader frame shows of it is measured (`engineVisibility.ts`).
 */
export function shownEnvelope<E extends MailEnvelope>(envelope: E): E {
  return {
    ...envelope,
    subject: shown(envelope.subject),
    from: shown(envelope.from),
    ...(envelope.preview !== undefined ? { preview: shown(envelope.preview) } : {}),
  };
}

export function shownEnvelopePage(page: MailEnvelopePage): MailEnvelopePage {
  return { ...page, messages: page.messages.map(shownEnvelope) };
}

export function shownMessage(message: MailMessage): MailMessage {
  return {
    ...message,
    subject: shown(message.subject),
    from: shown(message.from),
    to: shown(message.to),
    text: shown(message.text),
    attachments: Array.isArray(message.attachments) ? message.attachments.map((file) => ({ ...file, name: shown(file.name) })) : message.attachments,
  };
}

/**
 * A field as shown. A copy stored on this device before may lack a field (an older writer, a test's partial message):
 * what is not a text stays as it is, so the reader shows it as before rather than losing the whole message.
 */
function shown<T>(value: T): T {
  return (typeof value === "string" ? withoutDirectionSteering(value) : value) as T;
}
