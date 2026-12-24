import type { MailboxInfo } from "./types";
import type { RawImapEnvelope, RawImapEnvelopePage, RawImapMessage } from "./types";
import type { ImapBulkArgs, ImapBulkResult } from "./bulkActions";

/**
 * The ONE seam between the shared mail client and the platform (mail feinplan
 * G0.1). Everything above this interface — account model, IMAP/Graph branching,
 * folder logic, MIME/reply building, sanitising — is platform-neutral and lives
 * in `packages/ui/src/mail`. Below it sit two implementations:
 *
 *   desktop: `apps/desktop/src/services/mail/tauriMailTransport.ts` — a thin
 *            passthrough to the Rust commands in `mail_imap.rs`/`mail_smtp.rs`
 *   mobile: shared IMAP/SMTP over the native socket bridge
 *
 * The interface deliberately mirrors the Rust command surface 1:1, including
 * the numeric IMAP UIDs: the uid ↔ string-id mapping stays in `mailClient` so
 * both platforms inherit it (and its tests) instead of re-implementing it.
 *
 * Credentials are passed per call. Both transports pool authenticated sessions
 * by account, authentication mechanism and credential fingerprint.
 */

export interface ImapCreds {
  host: string;
  port: number;
  user: string;
  pass: string;
  /** For XOAUTH2, pass is an ephemeral access token, never a refresh token. */
  auth?: "password" | "xoauth2";
}

export interface ImapAttachment {
  name: string;
  mime: string;
  contentBase64: string;
}

/** One attachment's bytes (standard base64), under the index its message
 *  listed it with. */
export interface FetchedAttachment {
  index: number;
  contentBase64: string;
}

/**
 * What a transport answers when the mailbox is not the one the message was
 * read in any more: the server has renumbered it (a new UIDVALIDITY), and the
 * UID the caller holds now names another message, or none.
 */
export const MAIL_MAILBOX_CHANGED = "MAIL_MAILBOX_CHANGED";

export interface SmtpSendArgs {
  host: string;
  port: number;
  user: string;
  pass: string;
  auth?: "password" | "xoauth2";
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: ImapAttachment[];
  /** iCalendar payload for iMIP invitations (`text/calendar` alternative). */
  calendar?: string;
  calendarMethod?: string;
  cc?: string;
  bcc?: string;
}

export interface AppendDraftArgs {
  mailbox: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: ImapAttachment[];
  cc?: string;
  bcc?: string;
}

export interface MailTransport {
  bulkAction?(creds: ImapCreds, args: ImapBulkArgs): Promise<ImapBulkResult[]>;
  checkLogin(creds: ImapCreds): Promise<MailboxInfo[]>;
  listEnvelopes(creds: ImapCreds, args: { mailbox: string; offset: number; limit: number; beforeUid?: number }): Promise<RawImapEnvelopePage>;
  /*
   * Every action on ONE message names the epoch its UID was read under
   * (`uidValidity`, `0` where the server names none). The transport compares it
   * with the mailbox's epoch in the same session, after SELECT or EXAMINE and
   * before the UID command, and refuses a mailbox renumbered since with
   * `MAIL_MAILBOX_CHANGED`, touching nothing (plan `mail-einzelaktion-epoche`):
   * the same UID then names another message, or none.
   */
  fetchMessage(creds: ImapCreds, args: { mailbox: string; uid: number; uidValidity: number }): Promise<RawImapMessage>;
  /** The raw RFC 822 message as standard base64 (with padding, no line breaks)
   * of exactly the bytes the server holds — `saveEmlFile` decodes it. */
  fetchRaw(creds: ImapCreds, args: { mailbox: string; uid: number; uidValidity: number }): Promise<string>;
  fetchAttachment(creds: ImapCreds, args: { mailbox: string; uid: number; index: number; uidValidity: number }): Promise<string>;
  /**
   * Every attachment of ONE message the caller names, from one fetch of it.
   * `fetchAttachment` loads the whole message for a single file; a forward
   * wants all of them, and three files must not be three downloads.
   *
   * The answer holds what was found, in the order asked: an index the message
   * does not have is absent rather than an error. `uidValidity` is the epoch
   * the message was read under; a mailbox that has changed since is refused
   * with `MAIL_MAILBOX_CHANGED` before anything is fetched.
   *
   * Optional: a transport without it is asked file by file (`mailClient`).
   */
  fetchAttachments?(
    creds: ImapCreds,
    args: { mailbox: string; uid: number; indexes: number[]; uidValidity: number },
  ): Promise<FetchedAttachment[]>;
  appendDraft(creds: ImapCreds, args: AppendDraftArgs): Promise<void>;
  setSeen(creds: ImapCreds, args: { mailbox: string; uid: number; uidValidity: number; seen: boolean }): Promise<void>;
  setFlagged(creds: ImapCreds, args: { mailbox: string; uid: number; uidValidity: number; flagged: boolean }): Promise<void>;
  moveMessage(creds: ImapCreds, args: { mailbox: string; uid: number; uidValidity: number; target: string }): Promise<void>;
  /**
   * Sets or clears the `$Junk` keyword (S12). Optional twice over: a backend
   * without custom keywords leaves it out, and a server that rejects them makes
   * it throw. Callers treat both as "not trained", never as a failed action.
   */
  setJunk?(creds: ImapCreds, args: { mailbox: string; uid: number; uidValidity: number; junk: boolean }): Promise<void>;
  /** Creates a mailbox — used when an account has no junk folder at all.
   * Optional: backends with fixed well-known folders have nothing to create. */
  createMailbox?(creds: ImapCreds, args: { name: string }): Promise<void>;
  /**
   * ManageSieve (S13): reads the ACTIVE script and its name, so the caller
   * writes back into the same one. Optional — an account without a Sieve
   * server has no server-side filter, and Plainva then offers none.
   */
  /** The active script plus the extensions the server announced. The list
   * decides which rules can go server-side: a script with a `require` the
   * server lacks is rejected in full, taking every other rule with it. */
  sieveGet?(creds: ImapCreds, args: { host: string; port: number }): Promise<{ name: string; body: string; capabilities?: string[] }>;
  sievePut?(creds: ImapCreds, args: { host: string; port: number; name: string; body: string }): Promise<void>;
  deleteMessage(creds: ImapCreds, args: { mailbox: string; uid: number; uidValidity: number }): Promise<void>;
  searchEnvelopes(creds: ImapCreds, args: { mailbox: string; query: string; limit: number }): Promise<RawImapEnvelope[]>;
  listFlaggedEnvelopes(creds: ImapCreds, args: { mailbox: string; limit: number }): Promise<RawImapEnvelope[]>;
  send(args: SmtpSendArgs): Promise<void>;
  /**
   * Releases pooled IMAP connections — one account when `user` is given, all of
   * them otherwise. Optional: a transport that opens a connection per operation
   * has nothing to release, and callers must not depend on it having happened.
   */
  releaseSessions?(user?: string): Promise<void>;
}

/** Fire-and-forget release: a transport without a pool simply has nothing to do. */
export async function releaseMailSessions(user?: string): Promise<void> {
  const transport = current?.transport;
  if (!transport?.releaseSessions) return;
  try {
    await transport.releaseSessions(user);
  } catch {
    // Releasing is housekeeping — a failure must never surface as a mail error.
  }
}

/**
 * HTTP for the Microsoft Graph backend. Two functions because the desktop needs
 * them to differ: token POSTs must carry no `Origin` header (AADSTS90023), so
 * they go through a Rust relay while API calls use the Tauri http plugin. On
 * mobile the native bridge sends no Origin either — there both are the same
 * function.
 */
export interface MailHttp {
  api: typeof fetch;
  token: typeof fetch;
}

export interface MailPlatform {
  transport: MailTransport;
  http: MailHttp;
}

let current: MailPlatform | null = null;

/** Called once by the app shell before any mail screen is opened. */
export function setMailPlatform(platform: MailPlatform): void {
  current = platform;
}

export function hasMailPlatform(): boolean {
  return current !== null;
}

export function getMailPlatform(): MailPlatform {
  if (!current) {
    throw new Error("MailPlatform not registered — the app shell must call setMailPlatform() before using mail");
  }
  return current;
}

export function mailTransport(): MailTransport {
  return getMailPlatform().transport;
}

export function mailHttp(): MailHttp {
  return getMailPlatform().http;
}
