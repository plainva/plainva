import type { MailAccountConfig } from "./mailAccounts";
import { mailAccountKind, markMailAccountFetched } from "./mailAccounts";
import { mailTransport } from "./transport";
import { mailCredentials as creds, withMailCredentials } from "./mailCredentials";
import type {
  AttachmentFetchResult,
  MailboxInfo,
  MailEnvelope,
  MailEnvelopePage,
  MailListBelow,
  MailMessage,
  RawImapEnvelope,
  RawImapMessage,
} from "./types";
import { threadFields } from "./threading";
import { base64Bytes, decodeHeaderBlock, decodeWords, fieldMailboxes, headerAddresses, parseHeaders, previewFromBodyPrefix, uncertainFields } from "./net/mime";
import { MAIL_BULK_LIMIT, type MailBulkAction, type MailBulkResult } from "./bulkActions";
import { readVacation, vacationSupport, writeVacation, type VacationState } from "./vacation";
import type { VacationSettings } from "./sieveScript";
import { writeSieveRules, type SieveWriteResult } from "./sieveSync";
import type { RuleMailboxes } from "./sieveRules";
import type { MailRule } from "./rules";
import {
  graphListFolders,
  graphListEnvelopes,
  graphFetchMessage,
  graphFetchAttachment,
  graphFetchAttachments,
  graphFetchRaw,
  graphSetSeen,
  graphMove,
  graphSearchEnvelopes,
  graphSetFlagged,
  graphDeleteMessage,
  graphListFlaggedEnvelopes,
  graphSetRules,
} from "./graphMail";

/**
 * Backend-agnostic mail client. Two backends share one surface:
 *   - IMAP: reached through the injected MailTransport (desktop: the Rust
 *     commands, mobile: the native plugin). EXAMINE + BODY.PEEK for
 *     non-mutating reads, explicit STORE/COPY/EXPUNGE for user-requested
 *     changes. Numeric IMAP UIDs.
 *   - Microsoft Graph (graphMail.ts): direct-login OAuth, opaque string ids.
 * The public message identifier is therefore a STRING; for IMAP it is the
 * stringified numeric UID (mapped at this boundary), for Graph the opaque id.
 */

export type {
  MailFolderRole,
  MailboxInfo,
  MailEnvelope,
  MailEnvelopePage,
  MailListBelow,
  MailAttachmentInfo,
  AttachmentFetchFailure,
  AttachmentFetchResult,
  MailMessage,
} from "./types";

export async function checkMailLogin(account: Omit<MailAccountConfig, "id" | "label">, pass: string): Promise<MailboxInfo[]> {
  return mailTransport().checkLogin({ host: account.host, port: account.port, user: account.user, pass });
}

/** Mailbox list of a STORED account (folder rail + the draft dialog's picker). */
export async function listMailboxesFor(vaultPath: string, account: MailAccountConfig): Promise<MailboxInfo[]> {
  if (mailAccountKind(account) === "microsoft") return graphListFolders(vaultPath, account);
  return withMailCredentials(vaultPath, account, credential => mailTransport().checkLogin(credential));
}

export async function listEnvelopes(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  offset: number,
  limit: number,
  below?: MailListBelow
): Promise<MailEnvelopePage> {
  // "Load more" names the last row shown (`listBelow`): IMAP pages below its
  // UID, Graph below its date (`graphListEnvelopes`). A page below it ends the
  // folder (`end`) only where the transport proved nothing lies below
  // (`ended`) — never because it was short or came back empty: a page whose
  // mails were all expunged between the search and the fetch is empty with
  // more below (review `mail-abruf-nachzug-2-2`, Q1).
  const page: MailEnvelopePage = mailAccountKind(account) === "microsoft"
    ? await graphListEnvelopes(vaultPath, account, mailbox, offset, limit, below)
    : await withMailCredentials(vaultPath, account, credential => mailTransport().listEnvelopes(credential, {
      mailbox,
      offset,
      limit,
      beforeUid: below ? Number(below.lastId) : undefined,
    })).then(raw => ({
      total: raw.total,
      unseen: raw.unseen,
      messages: raw.messages.map(toEnvelope),
      ...(below && raw.ended ? { end: true } : {}),
    }));
  // The mailbox answered: from now on it is a working account on every device,
  // never an entry a failed setup left behind (finding 2026-09-24).
  void markMailAccountFetched(vaultPath, account);
  return page;
}

/**
 * Wire shape -> envelope: the uid becomes the string id, and the raw thread
 * headers go through the ONE shared normaliser (P9.1). Both transports forward
 * header text in whichever form their parser left it, so the normalising has to
 * happen here rather than twice below.
 */
function toEnvelope(m: RawImapEnvelope): MailEnvelope {
  const { messageId, inReplyTo, references, openingHead, openingBody, headLines: lines, ...shown } = m;
  const rest = { ...shown, ...headAsThePhoneReadsIt(lines, shown) };
  // The opening words, read where the transport did not read them (the
  // desktop): the same reader as the phone's list, over the same bytes.
  const preview = rest.preview ?? (openingBody !== undefined ? openingLine(openingHead ?? "", openingBody) : undefined);
  return { ...rest, ...(preview !== undefined ? { preview } : {}), id: String(m.uid), ...threadFields({ messageId, inReplyTo, references }) };
}

/**
 * The head fields a message shows, read out of the header lines its transport
 * handed on as sent (`headLines`), with the phone's own reader — the subject
 * with `decodeWords`, an address list with `headerAddresses`. The desktop's
 * parser leaves an encoded word it cannot read as it was written, and the
 * desktop showed it so where the phone read it (Fehlerliste 0.9.0 C7). Only
 * the fields asked for; nothing where there are no lines or they do not read.
 */
export function readHead<F extends "subject" | "from" | "to">(headBase64: string | undefined, fields: readonly F[]): Partial<Record<F, string>> {
  if (headBase64 === undefined) return {};
  let headers: Map<string, string>;
  try {
    headers = parseHeaders(decodeHeaderBlock(base64Bytes(headBase64)));
  } catch {
    return {};
  }
  const read: Partial<Record<F, string>> = {};
  for (const field of fields) {
    const value = headers.get(field);
    if (value === undefined) continue;
    read[field] = field === "subject" ? decodeWords(value) : headerAddresses(value);
  }
  return read;
}

/** An encoded word (RFC 2047) as it was written: what a parser that could not read it leaves. */
const ENCODED_WORD_LEFT = /=\?[^?\s]+\?[bq]\?[^?\s]*\?=/i;

/**
 * The subject, and a name list the transport's own parser could not read,
 * as the phone reads them (`readHead`). The subject is always taken from the
 * lines. An address list only where the transport's reading still holds an
 * encoded word: elsewhere the desktop's form of a list stands as it does —
 * how it writes a name with a comma differs from the phone's, and that is not
 * what this mends. And where the transport read none at all (a line of blanks
 * only ends the head for mail-parser, not for the phone): the lines' reading,
 * so the sender shown is the one a reply goes to (review mail-antwort-nachzug-2, F3).
 *
 * Where the lines say `From` or `To` is not certain (`uncertainFields`), it shows nothing, whatever the transport
 * read: mail-parser alone reads `\rFrom:` as a field and takes the last of two, so it could show a sender the rule
 * of both shells does not give (mail-kopf-feldname). The desktop's Rust client reads them so itself
 * (`shown_head` in mail_imap.rs); this holds the web view to it as well. Without lines the transport's reading stands.
 */
function headAsThePhoneReadsIt(lines: string | undefined, own: { from?: string; to?: string }): Partial<Record<"subject" | "from" | "to", string>> {
  const fields: Array<"subject" | "from" | "to"> = ["subject"];
  for (const field of ["from", "to"] as const) {
    const mine = own[field];
    if (mine !== undefined && (ENCODED_WORD_LEFT.test(mine) || mine.trim() === "")) fields.push(field);
  }
  const read = readHead(lines, fields);
  if (lines === undefined) return read;
  const uncertain = uncertainOfHead(lines);
  return {
    ...read,
    ...(uncertain.has("from") ? { from: "" } : {}),
    ...(uncertain.has("to") ? { to: "" } : {}),
  };
}

/** The fields the header lines handed on as sent (`headLines`) hold uncertain (`uncertainFields`); none without lines. */
function uncertainOfHead(headBase64: string | undefined): Set<string> {
  if (headBase64 === undefined) return new Set();
  try {
    return uncertainFields(decodeHeaderBlock(base64Bytes(headBase64)));
  } catch {
    return new Set();
  }
}

/** The opening line from base64 header lines and body bytes; "" where they do not read. */
export function openingLine(headBase64: string, bodyBase64: string): string {
  try {
    return previewFromBodyPrefix(base64Bytes(bodyBase64), undefined, parseHeaders(decodeHeaderBlock(base64Bytes(headBase64))));
  } catch {
    return "";
  }
}

/**
 * One message, as an action names it (plan `mail-einzelaktion-epoche`): its id
 * for the transport (an IMAP UID as a string, a Graph id) and the epoch an IMAP
 * UID was read under, `uidValidity`, `0` where the server names none. A UID
 * names a message only within its epoch: once the server has renumbered the
 * mailbox, the same number is another message, and every action on one
 * message is refused then with `MAIL_MAILBOX_CHANGED`, touching nothing.
 * Microsoft's ids do not move; its epoch is `0` and means nothing there.
 */
export interface MailRef {
  id: string;
  uidValidity: number;
}

/**
 * The reference of a message a list read, or `null` where an IMAP row carries
 * no epoch (a copy this device cached before the epoch was kept with it): such
 * a row never acts on the network by itself (`provenRef`).
 */
export function mailRef(account: MailAccountConfig, id: string, uidValidity: number | undefined): MailRef | null {
  if (mailAccountKind(account) === "microsoft") return { id, uidValidity: 0 };
  return Number.isInteger(uidValidity) ? { id, uidValidity: uidValidity! } : null;
}

export async function fetchMessage(vaultPath: string, account: MailAccountConfig, mailbox: string, ref: MailRef): Promise<MailMessage> {
  const id = ref.id;
  if (mailAccountKind(account) === "microsoft") return graphFetchMessage(vaultPath, account, mailbox, id);
  const { headLines, ...m } = await withMailCredentials(vaultPath, account, credential => mailTransport().fetchMessage(credential, { mailbox, uid: Number(id), uidValidity: ref.uidValidity }));
  return { ...m, ...headAsThePhoneReadsIt(headLines, m), ...mailboxesOfHead(headLines, m), id: String(m.uid) };
}

/**
 * The mailboxes of `From`, `To` and `Reply-To` (`MailMessage.fromList`, `replyToList`), where the transport did not read them itself (the
 * desktop's Rust client): out of the header lines it handed on as sent, with the phone's own reader
 * (`fieldMailboxes`), so a reply reads its recipients alike on both shells; an uncertain field (`uncertainFields`) gives none. A
 * header the lines do not hold, or no lines at all, give nothing, and a reply then reads the shown text the safe way (`storedMailboxes`). Pure.
 */
export function mailboxesOfHead(
  headBase64: string | undefined,
  own: Pick<RawImapMessage, "fromList" | "toList" | "replyToList">
): Pick<MailMessage, "fromList" | "toList" | "replyToList"> {
  if (own.fromList !== undefined && own.toList !== undefined && own.replyToList !== undefined) return {};
  if (headBase64 === undefined) return {};
  let headers: Map<string, string>;
  let uncertain: Set<string>;
  try {
    const block = decodeHeaderBlock(base64Bytes(headBase64));
    headers = parseHeaders(block);
    uncertain = uncertainFields(block);
  } catch {
    return {};
  }
  const fromList = own.fromList ?? fieldMailboxes(headers, uncertain, "from");
  const toList = own.toList ?? fieldMailboxes(headers, uncertain, "to");
  const replyToList = own.replyToList ?? fieldMailboxes(headers, uncertain, "reply-to");
  return {
    ...(fromList !== undefined ? { fromList } : {}),
    ...(toList !== undefined ? { toList } : {}),
    ...(replyToList !== undefined ? { replyToList } : {}),
  };
}

/** Raw RFC822 bytes, base64 (the ".eml beilegen" capture). */
export async function fetchRawMessage(vaultPath: string, account: MailAccountConfig, mailbox: string, ref: MailRef): Promise<string> {
  if (mailAccountKind(account) === "microsoft") return graphFetchRaw(vaultPath, account, mailbox, ref.id);
  return withMailCredentials(vaultPath, account, credential => mailTransport().fetchRaw(credential, { mailbox, uid: Number(ref.id), uidValidity: ref.uidValidity }));
}

/** One attachment's bytes, base64 (mail feinplan G3 — the first caller of the
 *  transport operation that has existed unused since the desktop client). */
export async function fetchAttachment(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  ref: MailRef,
  index: number
): Promise<string> {
  if (mailAccountKind(account) === "microsoft") return graphFetchAttachment(vaultPath, account, mailbox, ref.id, index);
  return withMailCredentials(vaultPath, account, credential => mailTransport().fetchAttachment(credential, { mailbox, uid: Number(ref.id), index, uidValidity: ref.uidValidity }));
}

/**
 * The attachments of ONE message the caller names, in as few round trips as
 * the backend allows — what a forward asks for when it opens.
 *
 * `fetchAttachment` costs the whole message per file over IMAP and two requests
 * per file with Microsoft. Here IMAP fetches the message once for all of them,
 * and Microsoft lists the attachments once and then asks for each.
 *
 * The answer has one entry per index asked, in that order: the bytes, or why
 * there are none. A file that did not come never takes the others with it. The
 * call itself rejects only when nothing could be asked at all — no sign-in, no
 * connection, or a mailbox that has been renumbered since the message was read
 * (`MAIL_MAILBOX_CHANGED`; `uidValidity` is the epoch it was read under, and
 * means nothing to Microsoft, whose ids do not move).
 */
export async function fetchAttachments(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  ref: MailRef,
  indexes: readonly number[]
): Promise<AttachmentFetchResult[]> {
  const wanted = [...new Set(indexes)];
  if (wanted.length === 0) return [];
  if (mailAccountKind(account) === "microsoft") return graphFetchAttachments(vaultPath, account, mailbox, ref.id, wanted);
  const transport = mailTransport();
  if (transport.fetchAttachments) {
    const found = await withMailCredentials(vaultPath, account, credential =>
      transport.fetchAttachments!(credential, { mailbox, uid: Number(ref.id), indexes: wanted, uidValidity: ref.uidValidity }));
    return wanted.map((index) => {
      const hit = found.find((f) => f.index === index);
      return hit ? { index, contentBase64: hit.contentBase64 } : { index, failure: "missing" as const };
    });
  }
  // A transport without the batch is asked file by file. Slower, and the same
  // answer: one that fails is one that failed.
  const answers: AttachmentFetchResult[] = [];
  for (const index of wanted) {
    try {
      answers.push({ index, contentBase64: await fetchAttachment(vaultPath, account, mailbox, ref, index) });
    } catch (e) {
      answers.push({ index, failure: "failed", detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return answers;
}

// ---- Mailbox actions (mail-client E4) -------------------------------------

/** IMAP chunks preserve the displayed mailbox epoch. Graph remains sequential
 * to respect provider throttling. A cancelled/uncertain run is not replayed. */
export async function applyMailBulk(vaultPath: string, account: MailAccountConfig, mailbox: string, messages: readonly Pick<MailEnvelope, "id" | "uidValidity">[], action: MailBulkAction, signal?: AbortSignal): Promise<MailBulkResult[]> {
  const result: MailBulkResult[] = [];
  const graph = mailAccountKind(account) === "microsoft";
  const transport = mailTransport();
  let uncertain = false;
  for (let offset = 0; offset < messages.length;) {
    const next = messages[offset];
    if (signal?.aborted || uncertain) {
      result.push(...messages.slice(offset).map(m => ({ id: m.id, status: "skipped" as const, reason: signal?.aborted ? "cancelled" as const : "connection" as const }))); break;
    }
    // An IMAP row without an epoch is a copy cached before it was kept: it never acts by itself.
    // `0` is an epoch ("the server names none"), compared like any other.
    if (!graph && !Number.isInteger(next.uidValidity)) {
      result.push({ id: next.id, status: "failed", reason: "changed" }); offset++; continue;
    }
    const chunk: typeof next[] = [];
    const size = !graph && transport.bulkAction ? MAIL_BULK_LIMIT : 1;
    while (offset < messages.length && chunk.length < size && messages[offset].uidValidity === next.uidValidity) chunk.push(messages[offset++]);
    try {
      if (!graph && transport.bulkAction) {
        const done = await withMailCredentials(vaultPath, account, credential => transport.bulkAction!(credential, { mailbox, uids: chunk.map(m => Number(m.id)), uidValidity: next.uidValidity!, action }));
        for (const m of chunk) {
          const found = done.find(r => r.uid === Number(m.id));
          result.push(found ? { id: m.id, status: found.status, reason: found.reason } : { id: m.id, status: "uncertain", reason: "connection" });
        }
      } else {
        // Graph, or a transport without the batch: one by one, each at the row's epoch (Graph's is 0).
        const ref: MailRef = graph ? { id: next.id, uidValidity: 0 } : { id: next.id, uidValidity: next.uidValidity! };
        if (action.kind === "seen") await setMessageSeen(vaultPath, account, mailbox, ref, action.value);
        else if (action.kind === "flagged") await setMessageFlagged(vaultPath, account, mailbox, ref, action.value);
        else if (action.kind === "move") await moveMessage(vaultPath, account, mailbox, ref, action.target);
        else await deleteMessagePermanently(vaultPath, account, mailbox, ref);
        result.push({ id: next.id, status: "done" });
      }
    } catch {
      // The write may have reached the provider even when its reply was lost.
      result.push(...chunk.map(m => ({ id: m.id, status: "uncertain" as const, reason: "connection" as const })));
    }
    uncertain = result.some(r => r.status === "uncertain");
  }
  return result;
}

/** Marks a message read/unread. */
export async function setMessageSeen(vaultPath: string, account: MailAccountConfig, mailbox: string, ref: MailRef, seen: boolean): Promise<void> {
  if (mailAccountKind(account) === "microsoft") return graphSetSeen(vaultPath, account, mailbox, ref.id, seen);
  await withMailCredentials(vaultPath, account, credential => mailTransport().setSeen(credential, { mailbox, uid: Number(ref.id), uidValidity: ref.uidValidity, seen }));
}

/** Sets or clears the message's flagged/starred marker. */
export async function setMessageFlagged(vaultPath: string, account: MailAccountConfig, mailbox: string, ref: MailRef, flagged: boolean): Promise<void> {
  if (mailAccountKind(account) === "microsoft") return graphSetFlagged(vaultPath, account, mailbox, ref.id, flagged);
  await withMailCredentials(vaultPath, account, credential => mailTransport().setFlagged(credential, { mailbox, uid: Number(ref.id), uidValidity: ref.uidValidity, flagged }));
}

/** Irreversible delete, exposed by the UI only while the Trash folder is open. */
export async function deleteMessagePermanently(vaultPath: string, account: MailAccountConfig, mailbox: string, ref: MailRef): Promise<void> {
  if (mailAccountKind(account) === "microsoft") return graphDeleteMessage(vaultPath, account, mailbox, ref.id);
  await withMailCredentials(vaultPath, account, credential => mailTransport().deleteMessage(credential, { mailbox, uid: Number(ref.id), uidValidity: ref.uidValidity }));
}

/**
 * Marks a message as junk (or not) with the `$Junk` keyword, where the server
 * takes it (S12). Throws when it does not — the caller reports "moved" instead
 * of "trained" rather than presenting a failure. Microsoft Graph has no such
 * keyword: there the move into the junk folder IS the signal.
 */
export async function setMessageJunk(vaultPath: string, account: MailAccountConfig, mailbox: string, ref: MailRef, junk: boolean): Promise<void> {
  if (mailAccountKind(account) === "microsoft") return;
  const transport = mailTransport();
  if (!transport.setJunk) return;
  await withMailCredentials(vaultPath, account, credential => transport.setJunk!(credential, { mailbox, uid: Number(ref.id), uidValidity: ref.uidValidity, junk }));
}

/** Creates a mailbox on the server — offered when an account has no junk
 * folder. Returns false when the backend cannot create folders at all. */
export async function createMailbox(vaultPath: string, account: MailAccountConfig, name: string): Promise<boolean> {
  const transport = mailTransport();
  if (mailAccountKind(account) === "microsoft" || !transport.createMailbox) return false;
  await withMailCredentials(vaultPath, account, credential => transport.createMailbox!(credential, { name }));
  return true;
}

/**
 * The out-of-office notice (S13). Builds the credentials the Sieve path needs
 * and hands the rest to the shared logic — a Microsoft account never touches
 * them, because Graph carries its own token.
 */
export async function getVacation(vaultPath: string, account: MailAccountConfig): Promise<VacationState> {
  const support = vacationSupport(account);
  const c = support.kind === "sieve" ? await creds(vaultPath, account) : { host: "", port: 0, user: "", pass: "" };
  return readVacation(vaultPath, account, c);
}

/** Returns false when the script must not be touched (a section Plainva did
 * not write and cannot parse) — the caller reports that instead of a success. */
export async function setVacation(vaultPath: string, account: MailAccountConfig, settings: VacationSettings): Promise<boolean> {
  const support = vacationSupport(account);
  const c = support.kind === "sieve" ? await creds(vaultPath, account) : { host: "", port: 0, user: "", pass: "" };
  return writeVacation(vaultPath, account, c, settings);
}

/**
 * Puts the rules on the server, where the account has a Sieve host (S15).
 *
 * Returns which rules stayed local and why — a rule the server cannot express
 * must not be uploaded, because a script with an unsupported `require` is
 * rejected in FULL, taking the out-of-office notice with it.
 */
export async function setMailRules(
  vaultPath: string,
  account: MailAccountConfig,
  rules: readonly MailRule[],
  mailboxes?: RuleMailboxes
): Promise<SieveWriteResult> {
  // Microsoft carries its own rule store; there is no script and nothing of
  // anyone else's to damage beyond the rules Plainva itself named.
  if (mailAccountKind(account) === "microsoft") return graphSetRules(vaultPath, account, rules, mailboxes);

  const support = vacationSupport(account);
  if (support.kind !== "sieve") return { ok: false, skipped: [] };
  return writeSieveRules(
    vaultPath,
    account.id,
    { host: support.host, port: support.port },
    await creds(vaultPath, account),
    rules,
    mailboxes
  );
}

/** Server-side flagged filter (not limited to the currently loaded page). */
export async function listFlaggedEnvelopes(vaultPath: string, account: MailAccountConfig, mailbox: string): Promise<MailEnvelope[]> {
  if (mailAccountKind(account) === "microsoft") return graphListFlaggedEnvelopes(vaultPath, account, mailbox);
  const page = await withMailCredentials(vaultPath, account, credential => mailTransport().listFlaggedEnvelopes(credential, { mailbox, limit: 200 }));
  return page.map(toEnvelope);
}

/** Moves a message to another mailbox (move, or delete = move to Trash). */
export async function moveMessage(vaultPath: string, account: MailAccountConfig, mailbox: string, ref: MailRef, target: string): Promise<void> {
  if (mailAccountKind(account) === "microsoft") return graphMove(vaultPath, account, mailbox, ref.id, target);
  await withMailCredentials(vaultPath, account, credential => mailTransport().moveMessage(credential, { mailbox, uid: Number(ref.id), uidValidity: ref.uidValidity, target }));
}

/** Full-text search in a mailbox; returns matching ENVELOPES, newest first —
 * server hits, not a filter over the loaded page. */
export async function searchEnvelopes(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  query: string
): Promise<MailEnvelope[]> {
  if (mailAccountKind(account) === "microsoft") return graphSearchEnvelopes(vaultPath, account, mailbox, query);
  const page = await withMailCredentials(vaultPath, account, credential => mailTransport().searchEnvelopes(credential, { mailbox, query, limit: 200 }));
  return page.map(toEnvelope);
}
