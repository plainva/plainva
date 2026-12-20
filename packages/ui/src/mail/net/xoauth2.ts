import { MAIL_AUTH_UNAVAILABLE } from "@plainva/core";

/** Stable, redacted authentication failure shared with the native mail bridge. */
export const MAIL_OAUTH_REJECTED = "MAIL_OAUTH_REJECTED";

/**
 * A server's words for "not now" in its answer to AUTHENTICATE: a response
 * code such as `[UNAVAILABLE]` or `[LIMIT]`, or text like Gmail's "Too many
 * simultaneous connections". The desktop's Rust transport reads the same words
 * (`says_later` in `mail_imap.rs`).
 */
export function saysLater(text: string): boolean {
  const lower = text.toLowerCase();
  return ["too many", "try again", "temporar", "unavailable", "later", "busy", "limit", "[inuse]", "[serverbug]"].some((word) => lower.includes(word));
}

/**
 * The verdict on a failed IMAP AUTHENTICATE XOAUTH2 (finding 2026-12-18): only
 * a tagged NO that does not say "later" refuses the sign-in. A BAD is a
 * protocol answer, not a refusal; a "not now" is `MAIL_AUTH_UNAVAILABLE`,
 * which the core's sign-in verdict waits out.
 */
export function imapXoauth2Refusal(response: { bad?: boolean; text: string }): string {
  // The server's words stay out of it, as for a refusal: an answer to a
  // credential is no place to copy text from.
  return response.bad || saysLater(response.text) ? MAIL_AUTH_UNAVAILABLE : MAIL_OAUTH_REJECTED;
}

/** The SMTP side: 535, 534 and 530 refuse the sign-in, a 4xx refuses it for now (`smtp_xoauth2_outcome` in `mail_smtp.rs`). */
export function smtpXoauth2Refusal(code: number): string | null {
  if (code === 235) return null;
  if (code === 530 || code === 534 || code === 535) return MAIL_OAUTH_REJECTED;
  if (code >= 400 && code <= 499) return `${MAIL_AUTH_UNAVAILABLE}: smtp error (${code})`;
  return `SMTP XOAUTH2 authentication ended with reply ${code}`;
}

export function xoauth2Payload(user: string, accessToken: string): string {
  // SASL separators and line breaks must never enter through credential fields.
  // eslint-disable-next-line no-control-regex
  if (!user || !accessToken || /[\x00-\x1f\x7f]/.test(user + accessToken)) throw new Error("Invalid OAuth mail credentials");
  const bytes = new TextEncoder().encode(`user=${user}\x01auth=Bearer ${accessToken}\x01\x01`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function isMailOAuthRejection(error: unknown): boolean {
  return (error instanceof Error ? error.message : String(error)) === MAIL_OAUTH_REJECTED;
}
