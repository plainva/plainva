import { replaceDelimited } from "@plainva/core";
import { formatMailbox, plainName, readableAddress, shownSenderMailbox, shownTextMailboxes, type Mailbox } from "./addressList";
import { utf8ToBase64 } from "./base64";
import { markdownToHtml } from "../lib/markdownToHtml";
import { markdownToPlainText } from "../lib/markdownToPlainText";
import { upsertFrontmatterKeys } from "@plainva/core";
import { buildNewNoteContent } from "../lib/newNoteContent";
import type { MailAccountConfig } from "./mailAccounts";
import { mailAccountKind, mailSendRoute } from "./mailAccounts";
import { withMailCredentials } from "./mailCredentials";
import { buildQuoteBlock, quoteText, FORWARD_SEPARATOR } from "./replyQuote";
import { mailMessageText } from "./messageText";
import { defuseRemoteImages } from "../lib/remoteImages";
import type { MailAddress, MailMessage } from "./types";
import { graphSendMail, graphAppendDraft } from "./graphMail";
import { mailTransport } from "./transport";

/** The property of a reply note that names the mailbox it leaves from (E6). */
export const REPLY_NOTE_MAILBOX = "mailbox";

/**
 * Mail export, draft storage and explicit submission through the user's SMTP
 * provider. Copy and mailto remain available without submitting a message.
 */

/** mailto: URLs break in the multi-KB range — keep well under it. */
const MAILTO_BODY_LIMIT = 1800;

export interface MailtoResult {
  url: string;
  truncated: boolean;
}

export function buildMailtoUrl(subject: string, body: string, to = ""): MailtoResult {
  const truncated = body.length > MAILTO_BODY_LIMIT;
  const clipped = truncated ? body.slice(0, MAILTO_BODY_LIMIT) + "…" : body;
  const params = new URLSearchParams();
  if (subject) params.set("subject", subject);
  if (clipped) params.set("body", clipped);
  // URLSearchParams encodes spaces as "+", which mail clients show literally.
  const query = params.toString().replace(/\+/g, "%20");
  return { url: `mailto:${encodeURIComponent(to)}${query ? "?" + query : ""}`, truncated };
}

/** Note content -> both clipboard flavors (composers keep the formatting,
 * plain-text targets stay clean). */
export function noteToClipboardFlavors(markdown: string): { html: string; text: string } {
  return { html: markdownToHtml(markdown), text: markdownToPlainText(markdown) };
}

/** Decodes an IMAP mailbox name from modified UTF-7 (RFC 3501): "&" opens a
 * modified-base64 run of UTF-16BE code units and "-" closes it; "&-" is a
 * literal "&". So "Entw&APw-rfe" -> "Entwürfe". Non-encoded names pass through.
 * Used for DISPLAY and folder-role matching only — IMAP commands keep the raw
 * (encoded) name. Pure. */
export function decodeImapUtf7(name: string): string {
  return replaceDelimited(name, "&", "-", (_m, run: string) => {
    if (run === "") return "&";
    const std = run.replace(/,/g, "/");
    const pad = (4 - (std.length % 4)) % 4;
    let bin: string;
    try {
      bin = atob(std + "=".repeat(pad));
    } catch {
      return _m; // not valid base64 — leave the run untouched
    }
    let out = "";
    for (let i = 0; i + 1 < bin.length; i += 2) {
      out += String.fromCharCode((bin.charCodeAt(i) << 8) | bin.charCodeAt(i + 1));
    }
    return out;
  });
}

/** Best-guess Trash mailbox for "delete" (a reversible move), or null when the
/** Special-use folder role an IMAP name looks like (name-based guess for
 * servers that state none). */
export type GuessedFolderRole = "inbox" | "sent" | "drafts" | "trash" | "junk" | "archive" | null;

/**
 * Classifies an IMAP mailbox NAME into a special-use role, across the languages
 * of the provider catalog (de/en/fr/es/pt/it/nl/pl/cz/ru/kr/jp/cn). Matches on
 * the DECODED last hierarchy segment — so "INBOX.Kunden" is NOT an inbox and a
 * "Sentinel"/"Junker" folder is not mistaken for sent/junk. Pure.
 */
export function classifyFolderRole(name: string, delimiter?: string): GuessedFolderRole {
  const seg = mailFolderLabel(name, delimiter).toLowerCase();
  // Whole decoded name too, so "[Gmail]/Bin" style special-use survives.
  const full = decodeImapUtf7(name).toLowerCase();
  const hit = (re: RegExp): boolean => re.test(seg) || re.test(full);
  // ASCII short words carry a word boundary so a user folder like "Sentinel",
  // "Junker", "Koszty" or "Archivierte Projekte" is not miscategorized;
  // non-ASCII tokens (CJK/Cyrillic) are distinctive enough as-is (JS `\b` is
  // ASCII-only and would never match them).
  if (hit(/^(inbox|posteingang|boîte de réception|bandeja de entrada|caixa de entrada|posta in arrivo|postvak in|odebrane|doručená|входящие|받은편지함|受信トレイ|收件箱)$/)) return "inbox";
  if (hit(/\bsent\b|gesendet|envoyé|enviad|inviat|verzonden|wys[łl]ane|odeslan|отправленн|보낸편지함|送信済み|已发送/)) return "sent";
  if (hit(/\bdrafts?\b|entw[uü]rf|brouillon|borrador|rascunho|bozze|concept|\brobocze\b|\bkoncepty?\b|черновик|임시보관함|下書き|草稿/)) return "drafts";
  // Outlook and Exchange name their trash "Deleted Items" in each language
  // ("Gelöschte Elemente", "Éléments supprimés", "Elementos eliminados", …):
  // without those, a Microsoft mailbox whose server states no role had no
  // trash on the phone (open-items plan 3.110 no. 7).
  if (hit(/\btrash\b|papierkorb|corbeille|papelera|lixeira|cestino|prullenbak|\bkosz\b|koš|корзина|удал[её]нн|휴지통|지운 편지함|ゴミ箱|削除済み|已删除|deleted|\bbin\b|gel[öo]scht|supprim|eliminad|eliminat|verwijderd|exclu[ií]d|usuni[eę]t|odstran[eě]n/)) return "trash";
  if (hit(/\bjunk\b|\bspam\b|pourriel|correo no deseado|posta indesiderata|ongewenst|niechcian|nevyžádan|спам|스팸|迷惑メール|垃圾/)) return "junk";
  if (hit(/\barchives?\b|\barchiv\b|archiwum|archivio|arquivo|архив|보관|アーカイブ|归档/)) return "archive";
  return null;
}

/**
 * The role a server STATES for a mailbox through an RFC 6154 special-use
 * attribute in its LIST reply (`\Junk`, `\Trash`, `\Sent`, `\Drafts`,
 * `\Archive`; Gmail's older `\Spam` and `\Inbox` spellings included). This is
 * the server's own word and beats every guess from the name: Gmail calls its
 * junk folder `[Gmail]/Spam` in English and something else in every other
 * language, and marks it `\Junk` in all of them. `\All`, `\Flagged` and
 * `\Important` are views, not places to file mail — they state no role.
 */
export function specialUseRole(attributes: readonly string[]): GuessedFolderRole {
  for (const raw of attributes) {
    const flag = raw.trim().toLowerCase();
    // A special-use attribute is a system flag: it starts with a backslash. A
    // keyword without one ("Junk" as a plain word) is not the server's claim.
    if (flag.charCodeAt(0) !== 92) continue;
    switch (flag.slice(1)) {
      case "junk":
      case "spam":
        return "junk";
      case "trash":
        return "trash";
      case "sent":
        return "sent";
      case "drafts":
        return "drafts";
      case "archive":
        return "archive";
      case "inbox":
        return "inbox";
      default:
    }
  }
  return null;
}

/**
 * Roles for a LIST reply: the stated special-use attribute first, the name
 * second. A name guess is NOT handed out for a role another mailbox states —
 * so "the junk folder" is the one the server marked, even when an older folder
 * called "Junk" sits next to it. (Asked about that older folder directly,
 * `isJunkFolder` still reads its name: for blocking remote images, one folder
 * too many is the safe side.)
 */
export function mailboxRoles<T extends { name: string; delimiter?: string; attributes: readonly string[] }>(
  entries: readonly T[]
): Array<{ name: string; delimiter?: string; role?: Exclude<GuessedFolderRole, null> }> {
  const stated = entries.map((entry) => specialUseRole(entry.attributes));
  const claimed = new Set(stated.filter((role): role is Exclude<GuessedFolderRole, null> => role !== null));
  return entries.map((entry, index) => {
    const guess = stated[index] === null ? classifyFolderRole(entry.name, entry.delimiter) : null;
    const role = stated[index] ?? (guess !== null && !claimed.has(guess) ? guess : null);
    return { name: entry.name, delimiter: entry.delimiter, role: role ?? undefined };
  });
}

/** Best-guess Trash mailbox for delete (localized), or null so the caller can
 * fall back to a flag. Matches names, returns the raw (IMAP) name. */
export function guessTrashMailbox(names: string[], delimiter?: string): string | null {
  return names.find((n) => classifyFolderRole(n, delimiter) === "trash") ?? null;
}

/** Best-guess drafts mailbox (localized), else a literal fallback. Matches
 * names, returns the raw (IMAP) name. */
export function guessDraftsMailbox(names: string[], delimiter?: string): string {
  return names.find((n) => classifyFolderRole(n, delimiter) === "drafts") ?? "Drafts";
}

/**
 * WHICH mailbox a draft is filed into (S29).
 *
 * Two tiers, and the order matters: a backend that STATES the role wins, and
 * only then does the name get guessed. Graph localizes its folder names, so
 * "Entwürfe" is a drafts folder that no English name list would ever match —
 * asking the name first would file the draft into a folder the user has to go
 * looking for.
 *
 * Returns null when the mailbox list is empty, because there is nothing to
 * choose from and inventing a name would produce a server error at APPEND
 * time. `guessDraftsMailbox` keeps its literal fallback for callers that have
 * a list but no match in it.
 */
export function resolveDraftsMailbox(
  boxes: readonly { name: string; role?: string; delimiter?: string }[],
): string | null {
  if (boxes.length === 0) return null;
  const stated = boxes.find((b) => b.role === "drafts");
  if (stated) return stated.name;
  return guessDraftsMailbox(
    boxes.map((b) => b.name),
    boxes.find((b) => b.delimiter)?.delimiter,
  );
}

/** Reply note: a NORMAL vault note addressed at the sender, with the
 * original quoted below — written in Plainva, sent later via draft/mailto.
 * `mailbox` is the address of the mailbox the message is in: sent later, the
 * note leaves from there (decision E6, `noteMailPrefill`). Its `to` is what the
 * phone's reply field shows (`replyFieldText` of `replyTarget`): a mail's `Reply-To` where it names a readable address,
 * else the sender; without a readable address it gives none. */
export function buildReplyNoteContent(message: Pick<MailMessage, "subject" | "from" | "fromList" | "replyToList" | "text" | "html">, dayKey: string, mailbox?: string): string {
  const subject = message.subject.trim().replace(/^(re|aw|antw):\s*/i, "");
  const title = `Re: ${subject || "E-Mail"}`;
  let content = buildNewNoteContent("Email", title);
  try {
    content = upsertFrontmatterKeys(content, { to: replyFieldText(replyTarget(message)) || undefined, [REPLY_NOTE_MAILBOX]: mailbox || undefined, date: dayKey });
  } catch {
    /* best effort */
  }
  // The quote is a note's text: a picture from the web in it becomes a link, as in a filed mail.
  const quoted = quoteText(defuseRemoteImages(mailMessageText(message)));
  content = (content.trimEnd() + "\n\n") + (quoted ? `\n${quoted}\n` : "");
  return content;
}

/**
 * Reply body: a blank area for the user's text, then the quoted original with
 * its attribution line — ready to drop into a real reply compose (SMTP send),
 * NOT a vault note. Pure.
 *
 * `attribution` comes ready-made from the shell, which is the layer that knows
 * the app language (the mail core deliberately carries no i18n). Without one,
 * a neutral line is built from the message itself so a caller that forgets
 * never produces an unattributed quote.
 */
export function buildReplyBody(
  message: Pick<MailMessage, "from" | "text" | "html" | "dateTs">,
  attribution?: string
): string {
  const line = attribution?.trim() || defaultAttribution(message);
  return `\n\n${buildQuoteBlock(mailMessageText(message), line)}\n`;
}

/** Fallback attribution: local date and sender, never a machine timestamp. */
function defaultAttribution(message: Pick<MailMessage, "from" | "dateTs">): string {
  if (!message.from) return "";
  // eslint-disable-next-line plainva/date-time-through-formatter -- the quoted header of a reply or a forward: written into the outgoing mail
  const when = message.dateTs > 0 ? new Date(message.dateTs).toLocaleString() : "";
  return when ? `${when} — ${message.from}:` : `${message.from}:`;
}

/**
 * The mailboxes a reply reads of one of a message's address headers: the ones read from the header itself
 * (`fromList`, `toList`: name and address apart, from all three ways a message is read), else, for a message stored
 * before it carried them, its shown text the safe way (`shownTextMailboxes`; a sender: `senderMailboxes`). The shown text is never read as an
 * address field: it carries a name unquoted, and a name never decides where a mail goes (review
 * mail-antwort-nachzug-1, H1). Only mailboxes whose address a server takes (`readableAddress`): an empty group
 * (`undisclosed-recipients:;`), a name without an address, an address with a control or format character or a blank
 * give none. Pure.
 */
export function storedMailboxes(list: readonly MailAddress[] | undefined, shown: string): Mailbox[] {
  return (list ?? shownTextMailboxes(shown)).filter((mailbox) => readableAddress(mailbox.address));
}

/** The sender's mailboxes a reply goes to: `fromList`, else the stored text as a sender, at most one (`shownSenderMailbox`). Pure. */
export function senderMailboxes(message: Pick<MailMessage, "from" | "fromList">): Mailbox[] {
  return (message.fromList ?? shownSenderMailbox(message.from)).filter((mailbox) => readableAddress(mailbox.address));
}

/** The addresses of `mailboxes`, comma-separated, as the desktop's reply field shows them; "" where none is readable. Pure. */
export function replyAddress(mailboxes: readonly Mailbox[]): string {
  return mailboxes.filter((mailbox) => readableAddress(mailbox.address)).map((mailbox) => mailbox.address).join(", ");
}

/**
 * The recipients a reply field shows where it keeps the sender's name (the phone's reply, the reply note): each
 * mailbox with a readable address as `Name <addr>`, the name quoted where a comma, a semicolon or a bracket would
 * split it again (`"Doe, John" <john@…>`, `formatMailbox`), or the address alone where the name holds a control or
 * format character (`plainName`); "" where there is no readable address. Pure.
 */
export function replyRecipient(mailboxes: readonly Mailbox[]): string {
  return mailboxes
    .filter((mailbox) => readableAddress(mailbox.address))
    .map((mailbox) => formatMailbox(plainName(mailbox.name) ? mailbox : { address: mailbox.address }))
    .join(", ");
}

/** Where a reply goes, and whether that is the mail's `Reply-To` rather than its sender (`replyTarget`). */
export interface ReplyTarget {
  mailboxes: Mailbox[];
  replyTo: boolean;
}

/**
 * Where a reply goes, as every common mail program does it: the mailboxes of the mail's `Reply-To`
 * (`replyToList`) where it names at least one readable address (a mailing list, a ticket system, several
 * addresses), else the sender's (`senderMailboxes`). A `Reply-To` without a readable address (blank, only names,
 * only a control or format character, an empty group) never takes a reply away from the sender, and neither does
 * one written twice (`fieldMailboxes` gives it no mailbox, on every way a message is read) or a message stored
 * before it was read. Pure.
 */
export function replyTarget(message: Pick<MailMessage, "from" | "fromList" | "replyToList">): ReplyTarget {
  const named = onePerAddress((message.replyToList ?? []).filter((mailbox) => readableAddress(mailbox.address)));
  return named.length > 0 ? { mailboxes: named, replyTo: true } : { mailboxes: onePerAddress(senderMailboxes(message)), replyTo: false };
}

/** `mailboxes` with each address once, the first spelling kept (an address is compared without case, as reply-all does; review mail-reply-to-2 G3). Pure. */
function onePerAddress(mailboxes: readonly Mailbox[]): Mailbox[] {
  const seen = new Set<string>();
  return mailboxes.filter((mailbox) => {
    const key = mailbox.address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * What a reply field that keeps a name shows (the phone's reply, the reply note's `to`): the sender as
 * `replyRecipient` writes it, but a `Reply-To` as its addresses alone (`replyAddress`). Nothing else on the screen
 * names a `Reply-To`, and in a one-line field a long name in front could hide that the reply goes somewhere other
 * than the sender the reader shows (review mail-reply-to-1, F1). Pure.
 */
export function replyFieldText(target: ReplyTarget): string {
  return target.replyTo ? replyAddress(target.mailboxes) : replyRecipient(target.mailboxes);
}

/** Reply-all recipients: where a reply goes (`replyTarget`) plus the original To recipients (`storedMailboxes`),
 * minus the account's own address, deduped (case-insensitive); addresses only. Where a `Reply-To` names only the
 * account itself, the sender stands in its place, so replying to all never loses the one who wrote (review
 * mail-reply-to-1, F3). Pure. */
export function replyAllRecipients(message: Pick<MailMessage, "from" | "fromList" | "to" | "toList" | "replyToList">, selfEmail: string): string {
  const self = selfEmail.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  const target = replyTarget(message);
  const onlySelf = target.replyTo && target.mailboxes.every((mailbox) => mailbox.address.toLowerCase() === self);
  const lead = onlySelf ? senderMailboxes(message) : target.mailboxes;
  for (const { address } of [...lead, ...storedMailboxes(message.toList, message.to)]) {
    const key = address.toLowerCase();
    if (key !== self && !seen.has(key)) {
      seen.add(key);
      out.push(address);
    }
  }
  return out.join(", ");
}

// The base64 helpers stand on their own (`base64.ts`): a note's export asks them without this module's text and
// sanitising (performance plan L5).
export { bytesToBase64, utf8ToBase64 } from "./base64";

/** Forwarded-message body (mail-client E1): the quoted original with a header
 * block, ready to drop into a compose draft. Pure. */
export function buildForwardBody(message: Pick<MailMessage, "subject" | "from" | "text" | "html" | "dateTs">): string {
  // The separator is shared grammar: it is how `quotedOriginalStart` recognises
  // a forward, so a signature lands ABOVE the forwarded message rather than
  // below it. The header field names stay English on purpose — mail convention.
  const header = [FORWARD_SEPARATOR];
  if (message.from) header.push(`From: ${message.from}`);
  // eslint-disable-next-line plainva/date-time-through-formatter -- the quoted header of a reply or a forward: written into the outgoing mail
  if (message.dateTs > 0) header.push(`Date: ${new Date(message.dateTs).toLocaleString()}`);
  if (message.subject) header.push(`Subject: ${message.subject}`);
  return `\n\n${header.join("\n")}\n\n${mailMessageText(message).trim()}\n`;
}

/** Escapes a string for use inside a RegExp character class / literal. Pure. */
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Display label for an IMAP mailbox name: drop a leading "[Gmail]/" special-use
 * container and show the last hierarchy segment. Splits at the server-stated
 * `delimiter` when known (so "mailbox.org Rechnungen" stays whole); otherwise
 * falls back to "/" or "." (the two common conventions). Pure. */
export function mailFolderLabel(name: string, delimiter?: string): string {
  const decoded = decodeImapUtf7(name);
  const stripped = decoded.replace(/^\[Gmail\]\//i, "");
  const splitter = delimiter ? new RegExp(escapeRe(delimiter)) : /[/.]/;
  const segs = stripped.split(splitter).filter(Boolean);
  return segs.length ? segs[segs.length - 1] : decoded;
}

/**
 * Picks the folder to open first: the backend-stated inbox role wins (Graph
 * says so authoritatively and language independently — a German mailbox calls
 * it "Posteingang"), then the English name heuristic, then the first folder.
 * Pure.
 */
export function pickInboxFolder(boxes: readonly { name: string; role?: string }[]): string | null {
  const byRole = boxes.find((b) => b.role === "inbox");
  if (byRole) return byRole.name;
  const byName = boxes.find((b) => /inbox/i.test(b.name));
  if (byName) return byName.name;
  return boxes[0]?.name ?? null;
}

/**
 * Sent folder, for reading a conversation across folders (findings P9.3): your
 * own replies live there, so a thread without it shows only one side of the
 * exchange. Backend role first (language independent), then the name heuristic;
 * null when the account has no recognisable Sent folder — the thread then simply
 * shows what the current folder holds. Pure.
 */
export function pickSentFolder(boxes: readonly { name: string; role?: string; delimiter?: string }[]): string | null {
  const byRole = boxes.find((b) => b.role === "sent");
  if (byRole) return byRole.name;
  const delimiter = boxes.find((b) => b.delimiter)?.delimiter;
  const byName = boxes.find((b) => classifyFolderRole(b.name, delimiter) === "sent");
  return byName?.name ?? null;
}

/** Trash folder for delete: backend role first, then the name heuristic. Pure. */
export function pickTrashFolder(boxes: readonly { name: string; role?: string; delimiter?: string }[]): string | null {
  const byRole = boxes.find((b) => b.role === "trash");
  if (byRole) return byRole.name;
  const delimiter = boxes.find((b) => b.delimiter)?.delimiter;
  return guessTrashMailbox(boxes.map((b) => b.name), delimiter);
}

/**
 * Whether a folder IS the trash of its account — the one rule for "Delete moves
 * to the trash" versus "Delete removes for good", in both shells and for every
 * row (plan P1). It is the folder Delete would move to, by the same choice
 * (`pickTrashFolder`: the role the server states, then the name). Asked of the
 * folder the MESSAGE lies in, never of the one on screen: in a conversation in
 * the trash, your reply from Sent is not in the trash and is not deleted for
 * good.
 */
export function isTrashMailbox(name: string, boxes: readonly { name: string; role?: string; delimiter?: string }[]): boolean {
  const trash = pickTrashFolder(boxes);
  return trash !== null && trash === name;
}

const ROLE_ORDER: GuessedFolderRole[] = ["inbox", "sent", "drafts", "archive", "junk", "trash"];

/** Orders mailbox names for the folder column: inbox first, then the usual
 * special-use folders (by their classified role, so it works across languages
 * and does not rank every "INBOX.x" child as an inbox), then the rest
 * alphabetically by display label. Pure. */
export function sortMailFolders(names: string[], delimiter?: string): string[] {
  const rank = (n: string): number => {
    const i = ROLE_ORDER.indexOf(classifyFolderRole(n, delimiter));
    return i < 0 ? ROLE_ORDER.length : i;
  };
  return [...names].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return mailFolderLabel(a, delimiter).localeCompare(mailFolderLabel(b, delimiter));
  });
}

/** An outgoing attachment (mail-client E5): base64 payload decoded natively. */
// The attachment's MIME type stands on its own (`attachmentMime.ts`): the carried files of a forward ask it without
// this module's text and sanitising (performance plan L5).
export { guessAttachmentMime } from "./attachmentMime";

export interface MailAttachment {
  name: string;
  mime: string;
  contentBase64: string;
}


/** Sends an outgoing message by the account's route (`mailSendRoute`): through
 * Microsoft Graph for a Microsoft mailbox, otherwise via the account's SMTP
 * submission host (mail-client E3), which then has to be set. The sender is
 * the account user unless an alias was chosen. Never relays — this only submits
 * the user's own mail. */
export async function sendMail(
  vaultPath: string,
  account: MailAccountConfig,
  to: string,
  subject: string,
  markdown: string,
  attachments: MailAttachment[] = [],
  /** When set, the message carries this iCalendar text as an inline
   * `text/calendar; method=…` invitation (iMIP) so Gmail renders it as an
   * event. The SMTP path builds a proper multipart/alternative + .ics copy. */
  calendar?: { ics: string; method?: string },
  /** Comma-separated Cc / Bcc recipients. */
  cc = "",
  bcc = "",
  /** Sender address chosen in the compose window (an alias from
   * `account.senders`); empty = the account's own address. */
  from = ""
): Promise<void> {
  if (!to.trim()) throw new Error("no recipient");
  const { html, text } = noteToClipboardFlavors(markdown);
  // The same decision the composers offer "Send" by — the two cannot disagree.
  const route = mailSendRoute(account);
  if (route === "graph") {
    // Microsoft Graph sends directly (no SMTP) via /me/sendMail. The compose flow
    // lifts the invite OUT of `attachments` into `calendar`; re-attach it as a
    // text/calendar file attachment so Outlook renders it as an invite (Graph has
    // no inline-iMIP concept). Without this the invitation was silently dropped.
    const msAttachments = calendar
      ? [...attachments, { name: "invite.ics", mime: `text/calendar; method=${calendar.method ?? "REQUEST"}`, contentBase64: utf8ToBase64(calendar.ics) }]
      : attachments;
    await graphSendMail(vaultPath, account, to, subject, html, msAttachments, cc, bcc, from);
    return;
  }
  if (route !== "smtp") throw new Error("no SMTP host configured for this account");
  await withMailCredentials(vaultPath, account, credential => mailTransport().send({
    ...credential,
    host: account.smtpHost!,
    port: account.smtpPort ?? 587,
    user: account.user,
    from: from.trim() || account.user,
    to,
    subject,
    text,
    html,
    attachments: attachments.length ? attachments : undefined,
    calendar: calendar?.ics,
    calendarMethod: calendar?.method,
    cc: cc.trim() || undefined,
    bcc: bcc.trim() || undefined,
  }));
}

/** Appends a \Draft message into the account's mailbox (IMAP APPEND). */
export async function appendDraft(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  to: string,
  subject: string,
  markdown: string,
  attachments: MailAttachment[] = [],
  cc = "",
  bcc = ""
): Promise<void> {
  const { html, text } = noteToClipboardFlavors(markdown);
  if (mailAccountKind(account) === "microsoft") {
    await graphAppendDraft(vaultPath, account, to, subject, html, attachments, cc, bcc);
    return;
  }
  await withMailCredentials(vaultPath, account, credential => mailTransport().appendDraft(
    credential,
    {
      mailbox,
      to,
      subject,
      text,
      html,
      attachments: attachments.length ? attachments : undefined,
      cc: cc.trim() || undefined,
      bcc: bcc.trim() || undefined,
    },
  ));
}
