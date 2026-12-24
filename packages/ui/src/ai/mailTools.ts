import { onlyWhiteSpace, type IDatabaseAdapter } from "@plainva/core";
import { inertLine, type QuarantinedText, type ToolManifest, type ToolOutcome } from "@plainva/core/ai";
import { listMailAccounts, mailAccountKind } from "../mail/mailAccounts";
import { cachedEnvelopes, cachedMessage } from "../mail/mailCache";
import { fetchMessage, listEnvelopes, listMailboxesFor, mailRef, searchEnvelopes } from "../mail/mailClient";
import type { MailEnvelope, MailMessage } from "../mail/types";
import { MAIL_MAILBOX_CHANGED } from "../mail/transport";
import { errorText } from "../lib/errorText";
import { hasVisibleText } from "../mail/visibleText";
import { textsAsShown } from "./fieldsInEngine";
import { checkFailure, readableBody, readableBodyInEngine, type ReadableBody } from "./quarantineText";

/**
 * The assistant's two mail tools (plan KI-Harness P4-4, ADR 0019), one
 * implementation for both shells on the mail client both share.
 *
 * A message is the text of a stranger who may have written it for exactly
 * this reader, and it is private as well. So the two halves of a message go
 * two ways:
 *
 * - the head — date, sender, subject, whether it is unread or carries a file —
 *   goes to the model that holds the tools, as one capped line without a live
 *   address, inside a data fence like every result;
 * - the body goes to no model that has a tool. `read_mail` hands it over as
 *   `quarantine`: a reader without tools reports on it (a model on this
 *   device where one is set up), and only its checked report comes back.
 *
 * Nothing here changes a mailbox: reading is EXAMINE and BODY.PEEK on IMAP
 * and a GET on Graph, so a message the assistant read stays unread, and the
 * mail client's offline copy is read but never written.
 */

export interface MailSourceAccount {
  id: string;
  /** The name the user gave the account, or its address. */
  label: string;
  address: string;
  /** The folder new mail arrives in. */
  inbox: string;
  /** Message ids are IMAP UIDs (numbers) — or opaque strings, for an account read through an API. */
  numericIds: boolean;
}

/** What the tools need of the vault's mail: the shell hands in `vaultMailSource`, a test its own. */
export interface MailSource {
  accounts(): Promise<MailSourceAccount[]>;
  /** The account's folder names as the account writes them. */
  folders(account: MailSourceAccount): Promise<string[]>;
  /** The newest messages of a folder; `offline` when they are this device's copy because the account did not answer. */
  newest(account: MailSourceAccount, folder: string, limit: number): Promise<{ messages: MailEnvelope[]; offline: boolean }>;
  /** Messages of a folder that match, newest first — the account's own search. */
  search(account: MailSourceAccount, folder: string, query: string): Promise<MailEnvelope[]>;
  /**
   * One message, at the epoch its number was listed under (`uidValidity`, plan
   * `mail-einzelaktion-epoche`; absent for an account whose ids do not move).
   * Over IMAP a renumbered folder refuses with `MAIL_MAILBOX_CHANGED`.
   */
  message(account: MailSourceAccount, folder: string, id: string, uidValidity?: number): Promise<MailMessage | null>;
}

/** The inbox by the name every IMAP server gives it; the Graph client maps it to its well-known folder. */
const INBOX = "INBOX";

/** The vault's mail accounts through the shared mail client. `vaultKey` is what the shell stores them under. */
export function vaultMailSource(vaultKey: string, db: () => IDatabaseAdapter | null | undefined): MailSource {
  const config = async (id: string) => (await listMailAccounts(vaultKey)).find((account) => account.id === id) ?? null;
  return {
    async accounts() {
      return (await listMailAccounts(vaultKey)).map((account) => ({
        id: account.id,
        label: account.label.trim() || account.user,
        address: account.user,
        inbox: INBOX,
        numericIds: mailAccountKind(account) !== "microsoft",
      }));
    },
    async folders(account) {
      const stored = await config(account.id);
      return stored ? (await listMailboxesFor(vaultKey, stored)).map((box) => box.name) : [];
    },
    async newest(account, folder, limit) {
      const stored = await config(account.id);
      if (!stored) return { messages: [], offline: false };
      try {
        return { messages: (await listEnvelopes(vaultKey, stored, folder, 0, limit)).messages, offline: false };
      } catch (error) {
        // No connection: what this device last showed of the folder, said as such.
        const copy = await cachedEnvelopes(db(), stored.id, folder, limit).catch(() => []);
        if (copy.length) return { messages: copy, offline: true };
        throw error;
      }
    },
    async search(account, folder, query) {
      const stored = await config(account.id);
      return stored ? searchEnvelopes(vaultKey, stored, folder, query) : [];
    },
    async message(account, folder, id, uidValidity) {
      const stored = await config(account.id);
      if (!stored) return null;
      // The copy on this device reads as it did before epochs were kept.
      const copy = await cachedMessage(db(), stored.id, folder, id, uidValidity).catch(() => null);
      if (copy) return copy;
      // A number without its epoch is never asked of the network: `readMail`
      // tells the model to list again.
      const ref = mailRef(stored, id, uidValidity);
      return ref ? fetchMessage(vaultKey, stored, folder, ref) : null;
    },
  };
}

const ACCOUNTS_MAX = 6;
const FOLDERS_LISTED = 40;
const FOLDER_MAX = 200;
const SENDER_MAX = 120;
const SUBJECT_MAX = 160;
const ATTACHMENTS_LISTED = 10;
/** What a reader takes of one message; a longer one is read from its beginning. */
export const MAIL_TEXT_MAX = 40_000;

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (ms: number) => {
  if (!Number.isFinite(ms) || ms <= 0) return "undated";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// Built at run time: a control character is never written into a source file as itself.
const CONTROL = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`);

/** A folder name a model gave: a short line without a control character — it reaches a mail server. */
function plainName(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  return name && name.length <= FOLDER_MAX && !CONTROL.test(name) ? name : null;
}

/**
 * A message's handle: enough to find it again in a later turn without any
 * state — the account (by the start of its id), the folder, the message id,
 * and where the id is an IMAP UID the epoch it was listed under (plan
 * `mail-einzelaktion-epoche`): across a renumbering the same number names
 * another message, and a follow-up question turns later must not read that
 * one. It is the model's to copy, so each part is checked when it comes back.
 */
export function mailHandle(account: Pick<MailSourceAccount, "id">, folder: string, id: string, uidValidity?: number): string {
  const parts = [account.id.slice(0, 8), encodeURIComponent(folder), encodeURIComponent(id)];
  if (uidValidity !== undefined && Number.isInteger(uidValidity) && uidValidity >= 0) parts.push(String(uidValidity));
  return parts.join("/");
}

export function parseMailHandle(
  handle: string,
  accounts: readonly MailSourceAccount[],
): { account: MailSourceAccount; folder: string; id: string; uidValidity?: number } | null {
  const parts = handle.trim().split("/");
  if ((parts.length !== 3 && parts.length !== 4) || parts.some((part) => !part)) return null;
  let uidValidity: number | undefined;
  if (parts.length === 4) {
    if (!/^(0|[1-9]\d{0,9})$/.test(parts[3]!) || Number(parts[3]) > 0xffffffff) return null;
    uidValidity = Number(parts[3]);
  }
  // Exactly one account: a handle that fits two addresses none.
  const matching = accounts.filter((account) => account.id.slice(0, 8) === parts[0]);
  if (matching.length !== 1) return null;
  const account = matching[0]!;
  let folder: string | null;
  let id: string;
  try {
    folder = plainName(decodeURIComponent(parts[1]!));
    id = decodeURIComponent(parts[2]!);
  } catch {
    return null;
  }
  if (!folder) return null;
  const idFits = account.numericIds ? /^[1-9]\d{0,9}$/.test(id) : /^[A-Za-z0-9+/=_-]{1,512}$/.test(id);
  if (!idFits || (uidValidity !== undefined && !account.numericIds)) return null;
  return { account, folder, id, ...(uidValidity !== undefined ? { uidValidity } : {}) };
}

/**
 * A message as a reader takes it. What the user sees is what is read: the
 * HTML part where there is one — as a reader would take a page down, without
 * what the markup hides —, otherwise the plain text. A plain part the mail
 * program never shows beside an HTML one is not read: it is the cheapest
 * place to put words only a model would find.
 */
export function mailDocument(message: MailMessage): { title: string; text: string; links: { text: string; url: string }[]; truncated: boolean } {
  return documentOf({ subject: message.subject, from: message.from, to: message.to }, message, readableBody(message, MAIL_TEXT_MAX));
}

/**
 * The head of a message as the reader shows it (review B7-14, rule 4): the subject, the sender, the recipients and the
 * names of the first files, each without the words that do not stand on screen in reading order (`fieldsInEngine.ts`).
 * What the app shows and writes of them stays as the mail has it.
 */
export interface ShownHead {
  subject: string;
  from: string;
  to: string;
  files: string[];
}

/**
 * A field as one capped line (`inertLine`), cut after its last whole word, with "…" where it was cut (review B7-14):
 * never the beginning of a word read as a word of its own (`word26` of `word264`).
 */
function capped(text: string | undefined, max: number): string {
  const line = inertLine(text, max + 1);
  if (line.length <= max) return line;
  const at = line.lastIndexOf(" ", max);
  return `${at > max / 2 ? line.slice(0, at) : line.slice(0, max)} …`;
}

/** What stands for a sender with no visible character, where the reader shows `mail.unknownSender`. */
export const UNKNOWN_SENDER = "(unknown sender)";
const senderLine = (sender: string) => (hasVisibleText(sender) ? sender : UNKNOWN_SENDER);

/** What stands for a field the mail has but whose every word the reader shows out of reading order. */
const LEFT_OUT = "(left out: not in reading order on screen)";

/** A field as read: what the reader shows of it, or `LEFT_OUT` where it shows none of its words in reading order. */
function asShown(written: string, shown: string): string {
  return shown || onlyWhiteSpace(written) ? shown : LEFT_OUT;
}

async function shownHead(message: MailMessage, signal?: AbortSignal): Promise<ShownHead> {
  const files = message.attachments.slice(0, ATTACHMENTS_LISTED);
  const written = [message.subject ?? "", message.from ?? "", message.to ?? "", ...files.map((file) => file.name ?? "")];
  const shown = await textsAsShown(
    written.map((text) => ({ text })),
    MAIL_TEXT_MAX,
    undefined,
    signal,
  );
  const read = shown.map((text, n) => asShown(written[n]!, text));
  return { subject: read[0]!, from: read[1]!, to: read[2]!, files: read.slice(3) };
}

/**
 * `mailDocument` as the assistant reads it (plan Umsetzung 0.9.x, B7; F23): what the reader shows judged by this
 * device's engine too, so that no word is read that only the place of another box hides, nor one that stands out of
 * reading order — in the body and in the head (review B7-14, rule 4). A check that breaks anywhere is one failure
 * (rule 7): nothing of the message is given beyond the lines the model gets beside it.
 */
export async function mailDocumentInEngine(message: MailMessage, signal?: AbortSignal): Promise<ReturnType<typeof documentOf> & { head: ShownHead | null }> {
  let head: ShownHead;
  try {
    head = await shownHead(message, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    const failed = checkFailure(error);
    return { title: "", text: "", links: [], truncated: false, finding: failed.finding, note: failed.text, head: null };
  }
  let document: ReturnType<typeof documentOf>;
  try {
    document = documentOf(head, message, await readableBodyInEngine(message, MAIL_TEXT_MAX, undefined, signal), true);
  } catch (error) {
    if (signal?.aborted) throw error;
    const failed = checkFailure(error);
    return { title: "", text: "", links: [], truncated: false, finding: failed.finding, note: failed.text, head };
  }
  return { ...document, head };
}

function documentOf(head: Pick<ShownHead, "subject" | "from" | "to"> & { files?: string[] }, message: MailMessage, body: ReadableBody, findingApart = false): ReturnType<typeof mailDocument> & { finding?: ReadableBody["finding"]; note?: string } {
  // Plainva's own finding is no content of the mail (review B7-8, S-3): for the assistant it goes beside the text, not into it.
  if (findingApart && body.finding) return { title: head.subject, text: "", links: [], truncated: false, finding: body.finding, note: body.text };
  const files = (head.files ?? []).filter(Boolean);
  const lines = [`From: ${senderLine(head.from)}`, head.to ? `To: ${head.to}` : "", `Date: ${stamp(message.dateTs)}`, `Subject: ${head.subject}`, files.length ? `Files: ${files.join("; ")}` : ""].filter(Boolean).join("\n");
  return { title: head.subject, text: `${lines}\n\n${body.text || "(The message has no text.)"}`, links: body.links, truncated: body.truncated };
}

function size(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The head of one message as the model with the tools reads it: capped lines, no live address — of the head as the
 * reader shows it; where its check failed (`null`), the date and the account alone.
 */
function headLines(head: ShownHead | null, message: MailMessage, account: MailSourceAccount, folder: string): string[] {
  const where = `Account: ${inertLine(account.label, 80)}, folder ${inertLine(folder, 80)}`;
  // Read as the screen shows it: where the reader says the head was not read in full, the model is told so too, in
  // Plainva's own fixed sentence beside the text, never inside it (review sec-0-9-11-1, F1).
  const limit = message.headLimit ? [HEAD_LIMIT_NOTE] : [];
  if (!head) return [`Date: ${stamp(message.dateTs)}`, where, ...limit];
  const lines = [`Message: ${capped(head.subject, SUBJECT_MAX) || "(no subject)"}`, `From: ${senderLine(capped(head.from, SENDER_MAX))}`];
  const to = capped(head.to, 200);
  if (to) lines.push(`To: ${to}`);
  lines.push(`Date: ${stamp(message.dateTs)}`, where);
  if (message.attachments.length) {
    const listed = message.attachments.slice(0, ATTACHMENTS_LISTED).map((file, n) => {
      const detail = [inertLine(file.mime, 60), size(file.size)].filter(Boolean).join(", ");
      // Short, as on main: these lines reach the model with the tools unquarantined (threat model T18). The whole
      // measured name goes with the message's text, in quarantine (`documentOf`), as the subject and the names do.
      return `${capped(head.files[n], 80) || "(unnamed)"}${detail ? ` (${detail})` : ""}`;
    });
    const more = message.attachments.length - listed.length;
    lines.push(`Attachments, not read: ${listed.join("; ")}${more > 0 ? `; and ${more} more` : ""}`);
  }
  return [...lines, ...limit];
}

/** What the model is told of a message the reader says was not read in full (`MailMessage.headLimit`, `mail.headLimit`). */
export const HEAD_LIMIT_NOTE = "[Plainva did not read this message's header in full: it is unusually large. The date or attachments may be missing above, and the text may be read wrong; the person can keep the whole message by saving it as a note with \"+ .eml\".]";

const NO_ACCOUNT = "No mail account is connected in this vault.";
/** What the model is told where the check of a list's senders and subjects broke (review B7-14, rule 7). */
export const LIST_CHECK_FAILED = "[Plainva's check of which words of these senders and subjects the mail list shows failed, so they are left out above. This says nothing about the messages themselves; the person can read them in the mail app.]";
/** What the model is told where a list's senders and subjects were too long to check in time. */
export const LIST_TOO_LONG_TO_CHECK = "[These senders and subjects are too long for Plainva to check in time which of their words the mail list shows, so they are left out above. The person can read them in the mail app.]";
const NO_MESSAGE = "No message with this handle. search_mail lists messages with their handles.";
/** A handle from before the folder was renumbered, or from before handles named the epoch: list again. */
const LIST_AGAIN = "This handle no longer names a message for sure: the folder may have been renumbered since it was listed. Call search_mail again and use the new handle.";

async function searchMail(source: MailSource, a: Record<string, unknown>, signal?: AbortSignal): Promise<ToolOutcome> {
  const all = await source.accounts();
  if (!all.length) return { content: NO_ACCOUNT };
  const wanted = typeof a.account === "string" ? a.account.trim().toLowerCase() : "";
  const accounts = (wanted ? all.filter((account) => account.label.toLowerCase().includes(wanted) || account.address.toLowerCase().includes(wanted)) : all).slice(0, ACCOUNTS_MAX);
  if (!accounts.length) return { content: `No mail account matches "${inertLine(a.account, 80)}". Accounts: ${all.map((account) => inertLine(account.label, 80)).join("; ")}.`, isError: true };
  const query = typeof a.query === "string" ? a.query.replace(/\s+/g, " ").trim() : "";
  const limit = Number(a.limit) || 10;
  const named = a.folder === undefined || a.folder === "" ? null : plainName(a.folder);
  if (a.folder !== undefined && a.folder !== "" && !named) return { content: "Give the folder by its name.", isError: true };

  const rows: { account: MailSourceAccount; folder: string; envelope: MailEnvelope }[] = [];
  const notes: string[] = [];
  for (const account of accounts) {
    let folder = account.inbox;
    try {
      if (named && named.toLowerCase() !== account.inbox.toLowerCase()) {
        // Only a folder the account lists is asked for: the name reaches the server as the account wrote it, never as a model did.
        const folders = await source.folders(account);
        const exact = folders.find((name) => name.toLowerCase() === named.toLowerCase());
        if (!exact) {
          notes.push(`${inertLine(account.label, 80)} has no folder "${inertLine(named, 80)}". Its folders: ${folders.slice(0, FOLDERS_LISTED).map((name) => inertLine(name, 80)).join("; ") || "none"}.`);
          continue;
        }
        folder = exact;
      }
      if (query) {
        for (const envelope of await source.search(account, folder, query)) rows.push({ account, folder, envelope });
      } else {
        const page = await source.newest(account, folder, limit);
        for (const envelope of page.messages) rows.push({ account, folder, envelope });
        if (page.offline) notes.push(`${inertLine(account.label, 80)} could not be reached: these are the messages this device saw last.`);
      }
    } catch {
      // The reason may quote a server's words or an address: the model is told that, not why.
      notes.push(`${inertLine(account.label, 80)} could not be reached.`);
    }
  }
  rows.sort((x, y) => y.envelope.dateTs - x.envelope.dateTs);
  const shown = rows.slice(0, limit);
  const several = accounts.length > 1;
  // Each sender and subject as the reader shows it (review B7-14, rule 4): one check for the whole list. Where it breaks,
  // the list goes without them and the model is told so (rule 7).
  let fields: string[] | null = null;
  let failed: ReturnType<typeof checkFailure> | null = null;
  const written = shown.flatMap(({ envelope }) => [envelope.from ?? "", envelope.subject ?? ""]);
  try {
    fields = (await textsAsShown(written.map((text) => ({ text })), MAIL_TEXT_MAX, undefined, signal)).map((text, n) => asShown(written[n]!, text));
  } catch (error) {
    if (signal?.aborted) throw error;
    failed = checkFailure(error);
  }
  const lines = shown.map(({ account, folder, envelope }, n) => {
    const marks = [envelope.seen ? "" : "unread", envelope.flagged ? "flagged" : "", envelope.hasAttachments ? "attachment" : ""].filter(Boolean).join(", ");
    const where = several ? ` · ${inertLine(account.label, 40)}` : "";
    const head = fields ? `${senderLine(capped(fields[2 * n], SENDER_MAX))} · ${capped(fields[2 * n + 1], SUBJECT_MAX) || "(no subject)"}` : "(sender and subject not checked)";
    return `- ${stamp(envelope.dateTs)} · ${head}${marks ? ` · ${marks}` : ""}${where} (message "${mailHandle(account, folder, envelope.id, envelope.uidValidity)}")`;
  });
  const what = query ? `matching "${inertLine(query, 120)}"` : "newest first";
  const head = `Mail in ${named ? `the folder "${inertLine(named, 80)}"` : "the inbox"}, ${what}:`;
  const more = rows.length > shown.length ? `\n\n${rows.length - shown.length} more match; narrow the search, or ask for more with a higher limit.` : "";
  const body = lines.length ? `${head}\n${lines.join("\n")}${more}` : query ? "No message matches." : "No messages.";
  const failedAll = !lines.length && notes.length === accounts.length;
  const finding = failed ? { note: failed.finding === "check_failed" ? LIST_CHECK_FAILED : LIST_TOO_LONG_TO_CHECK, finding: failed.finding } : {};
  return { content: [body, ...notes].join("\n\n"), origin: { kind: "mail" }, ...(failedAll ? { isError: true } : {}), ...finding };
}

async function readMail(source: MailSource, a: Record<string, unknown>, signal?: AbortSignal): Promise<ToolOutcome> {
  const accounts = await source.accounts();
  if (!accounts.length) return { content: NO_ACCOUNT };
  const at = typeof a.message === "string" ? parseMailHandle(a.message, accounts) : null;
  if (!at) return { content: NO_MESSAGE, isError: true };
  // A number without the epoch it was listed under (a list read offline from
  // the copy) reads the copy as before; the source asks nothing of the network
  // for it, and where there is no copy the model lists again.
  const unproven = at.account.numericIds && at.uidValidity === undefined;
  let message: MailMessage | null;
  try {
    message = await source.message(at.account, at.folder, at.id, at.uidValidity);
  } catch (error) {
    if (errorText(error).includes(MAIL_MAILBOX_CHANGED)) return { content: LIST_AGAIN, isError: true };
    message = null;
  }
  if (!message && unproven) return { content: LIST_AGAIN, isError: true };
  if (!message) return { content: "The message could not be read: it may have been moved or deleted, or its account cannot be reached.", isError: true };
  // A message is read in one pass that holds the interface while it runs; the
  // interface gets its turn first, so reading many mails one after another
  // never holds it for longer than one (review of 2026-11-17).
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const document = await mailDocumentInEngine(message, signal);
  const origin = { kind: "mail" as const, account: inertLine(at.account.label, 80) };
  const content = headLines(document.head, message, at.account, at.folder).join("\n");
  // Plainva found the text too long to check, or not safe to show, or its check broke (review B7-8, S-3; review B7-14,
  // rule 7): the reader model is asked nothing, the model is told so in a fixed sentence, and the conversation keeps it
  // as a mark.
  if (document.finding) return { content, origin, note: document.note!, finding: document.finding };
  const quarantine: QuarantinedText = {
    title: document.title,
    text: document.text,
    links: document.links,
    question: typeof a.question === "string" ? a.question : "",
    origin,
    ...(document.truncated ? { truncated: true } : {}),
  };
  return { content, origin, quarantine };
}

/** Runs one of the two mail tools; `null` for any other tool. A shell without mail answers that there is none. */
export async function mailToolOutcome(source: MailSource | undefined, tool: ToolManifest, args: unknown, signal?: AbortSignal): Promise<ToolOutcome | null> {
  if (tool.name !== "search_mail" && tool.name !== "read_mail") return null;
  if (!source) return { content: NO_ACCOUNT };
  const a = (args ?? {}) as Record<string, unknown>;
  return tool.name === "search_mail" ? searchMail(source, a, signal) : readMail(source, a, signal);
}
