/**
 * The public mail shapes, shared by both backends and both shells (feinplan
 * G0.1). Extracted from `mailClient.ts` so the transport interface can name
 * them without importing the client.
 */

/** Special-use role of a mailbox, where the backend states it authoritatively
 * (Graph well-known folders). IMAP leaves it unset — there the role is guessed
 * from the name, which only works for English/known conventions. */
export type MailFolderRole = "inbox" | "drafts" | "sent" | "trash" | "junk" | "archive";

export interface MailboxInfo {
  name: string;
  role?: MailFolderRole;
  /** Server-stated IMAP hierarchy delimiter (Graph folders use "/"). Lets the
   * UI split nested names at the real separator instead of guessing. */
  delimiter?: string;
}

export interface MailEnvelope {
  id: string;
  /** Unknown on an old cached row; refresh before changing an IMAP UID. */
  uidValidity?: number;
  /** Undefined means metadata is missing, never "no attachment". */
  hasAttachments?: boolean;
  subject: string;
  from: string;
  dateTs: number;
  seen: boolean;
  flagged: boolean;
  /**
   * Opening words of the body, for the third line of a mobile list row (device
   * report B3). Rides along in the envelope request — Graph carries
   * `bodyPreview` anyway and IMAP takes a truncated body prefix in the same
   * FETCH — so it never costs a second roundtrip. Absent or empty when the
   * server gave nothing usable; the row then shows two lines.
   */
  preview?: string;
  /**
   * Thread identity (findings P9.1), for grouping a conversation. Rides along in
   * the same request as everything else above — Graph hands out its own
   * `conversationId`, IMAP the RFC chain in the same header FETCH.
   *
   * `threadId` is the provider's own grouping when it has one; the three RFC
   * fields are what IMAP gives, normalised WITHOUT angle brackets by the one
   * shared parser (`threading.ts`). All optional: a server that says nothing
   * leaves them absent, and grouping then falls back to the subject.
   */
  threadId?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
}

export interface MailEnvelopePage {
  total: number;
  /** Unread (\Unseen) count for the mailbox — the folder badge/status use this. */
  unseen: number;
  messages: MailEnvelope[];
  /**
   * Set on a page asked for below the list shown ("Load more", `MailListBelow`)
   * when the server had fewer messages there than were asked for: nothing lies
   * below these rows now, whatever `total` says (arrivals since count in it).
   */
  end?: boolean;
}

/**
 * Where "Load more" goes on from: the last row the list shows (plan
 * `mail-abruf-nachzug-2`). IMAP pages below its UID; Graph below its date
 * (`graphListEnvelopes`), so a message deleted or moved on another device
 * between two pages moves no row past the seam.
 */
export interface MailListBelow {
  /** The server's id of the last row shown: an IMAP UID, a Graph message id. */
  lastId: string;
  /** Its date in ms (Graph's `receivedDateTime`; 0 where it has none). */
  dateTs: number;
  /** How many rows of the list fall in the second of that date, the last one among them. */
  sameDate: number;
  /** How many rows the list shows. */
  shown: number;
}

export interface MailAttachmentInfo {
  index: number;
  name: string;
  mime: string;
  size: number;
}

/**
 * Why one attachment did not come when its bytes were asked for.
 *
 *  - `missing`: the message has no attachment under that index (any more).
 *  - `notAFile`: the backend lists it, but it has no bytes of its own — an
 *    Outlook item attached to a Microsoft message, or a link to a cloud file.
 *  - `failed`: asking for it failed (connection, server); it may come next time.
 */
export type AttachmentFetchFailure = "missing" | "notAFile" | "failed";

/** One attachment's answer in a batch: its bytes, or why there are none. */
export interface AttachmentFetchResult {
  index: number;
  /** Standard base64 of the file's bytes — present exactly when it came. */
  contentBase64?: string;
  failure?: AttachmentFetchFailure;
  /** The backend's own words for a `failed` one. */
  detail?: string;
}

/**
 * One mailbox of a message's address header, its name apart from its address: what a reply reads its recipients
 * from. The `from`/`to` texts beside it are for showing and never for sending: they carry a name unquoted, so a
 * name like `evil@attacker.example, Bob` could not be told from a second mailbox there (review
 * mail-antwort-nachzug-1, H1).
 */
export interface MailAddress {
  /** The display name, decoded (RFC 2047) and unquoted; absent where the mailbox has none. */
  name?: string;
  /** The address, as the header holds it; not checked (`readableAddress`). */
  address: string;
}

export interface MailMessage {
  id: string;
  subject: string;
  from: string;
  to: string;
  /**
   * The mailboxes of `From` and `To`, read from the header as sent by the one reader of both shells
   * (`headerMailboxes`), or from Graph's own fields. Absent on a message stored before they existed (the body
   * cache keeps its format): a reply then reads the shown text the safe way (`storedMailboxes` in `mailOut.ts`).
   */
  fromList?: MailAddress[];
  toList?: MailAddress[];
  dateTs: number;
  text: string | null;
  html: string | null;
  attachments: MailAttachmentInfo[];
  /** IMAP mailbox epoch; paired with UID for a safe fallback identity. */
  uidValidity?: number;
  /** RFC Message-ID for cross-folder identity (notably Gmail All Mail). */
  providerMessageId?: string;
  /** RFC 2369 `List-Unsubscribe`, verbatim as the sender wrote it (S23). */
  listUnsubscribe?: string;
  /** RFC 8058 `List-Unsubscribe-Post` — the sender's one-click promise. */
  listUnsubscribePost?: string;
  /**
   * The mailboxes of RFC 5322 `Reply-To`, read as `fromList` is: where a reply goes instead of the sender
   * (`replyTarget` in `mailOut.ts`). Absent on a mail without it and on a record stored before it was read; empty
   * where the header is written twice (`fieldMailboxes`) or names no address. Each of these replies to the sender.
   * Nothing shows it: the reply field does, as addresses alone (`replyFieldText`).
   */
  replyToList?: MailAddress[];
  /**
   * The message was not read in full: the desktop's parser stopped at one of its header limits (a header block over
   * 1 MiB, more than 65 536 fields or 262 144 values) and skipped the fields past it. The date may show empty, a file
   * whose part lost its head is missing and a text whose Content-Type was skipped may be shown wrong (sender,
   * recipients and subject are read again from `headLines`); the reader says so (`mail.headLimit`, `MailHeadLimitNotice`); the assistant reads such a message
   * with the same notice. Absent otherwise. The phone reads the whole head and never sets it (parity catalog
   * `mail-header-limits`).
   */
  headLimit?: true;
}

// ---- IMAP wire shapes (numeric uid), mapped to the string-id surface in
// mailClient. The transport speaks these; nothing above it does.

export interface RawImapEnvelope {
  uid: number;
  uidValidity?: number;
  hasAttachments?: boolean;
  subject: string;
  from: string;
  dateTs: number;
  seen: boolean;
  flagged: boolean;
  /** See MailEnvelope.preview — built from the truncated body prefix. */
  preview?: string;
  /**
   * What the opening line is read from where the transport did not read it
   * itself (the desktop's Rust client, Sammelplan § 3.78 Nr. 11): the
   * message's CONTENT-TYPE and CONTENT-TRANSFER-ENCODING header lines and the
   * first bytes of its body, each base64. `mailClient` reads them with the
   * phone's own reader (`previewFromBodyPrefix`), so the line is the same.
   */
  openingHead?: string;
  openingBody?: string;
  /**
   * The SUBJECT and FROM header lines as the server sent them, base64, where
   * the transport did not read them itself (the desktop's Rust client):
   * `mailClient` reads `subject` and `from` out of them with the phone's own
   * reader (Fehlerliste 0.9.0 C7), so a head reads alike on both shells.
   */
  headLines?: string;
  /**
   * Thread headers AS THE SERVER WROTE THEM (findings P9.1): both transports
   * forward the header value and `mailClient` runs the one shared normaliser
   * over it. The Rust path parses with mail-parser (brackets already stripped),
   * the socket path forwards the raw text — the normaliser accepts both, which
   * is the point of having exactly one.
   */
  messageId?: string;
  inReplyTo?: string;
  /** Space-joined, the header's own form. */
  references?: string;
}

export interface RawImapEnvelopePage {
  total: number;
  unseen: number;
  messages: RawImapEnvelope[];
  /**
   * Proven: no message lies below the ones returned — the page reached the
   * oldest message by sequence, or the UIDs searched below it were no more
   * than were asked for. A short page alone proves nothing: `UID FETCH` leaves
   * out a message expunged since the search (RFC 3501 §6.4.8), so the page can
   * be one short with more below (review `mail-abruf-nachzug-2-1`, H2) — or
   * empty, every message of it expunged in between (round 2, Q1). Every
   * transport says it; nothing else ends a folder (`listEnvelopes`).
   */
  ended: boolean;
}

export interface RawImapMessage {
  uid: number;
  subject: string;
  from: string;
  to: string;
  /** See `MailMessage.fromList`; the phone's transport reads them itself, the desktop's from `headLines`. */
  fromList?: MailAddress[];
  toList?: MailAddress[];
  dateTs: number;
  text: string | null;
  html: string | null;
  attachments: MailAttachmentInfo[];
  uidValidity?: number;
  providerMessageId?: string;
  /** RFC 2369 `List-Unsubscribe`, verbatim as the sender wrote it (S23). */
  listUnsubscribe?: string;
  /** RFC 8058 `List-Unsubscribe-Post` — the sender's one-click promise. */
  listUnsubscribePost?: string;
  /** See `MailMessage.replyToList`; the phone's transport reads it itself, the desktop's from `headLines`. */
  replyToList?: MailAddress[];
  /** The SUBJECT, FROM, TO and REPLY-TO header lines as sent, base64 — see `RawImapEnvelope.headLines`. */
  headLines?: string;
  /** See `MailMessage.headLimit`; only the desktop's transport sets it. */
  headLimit?: true;
}
