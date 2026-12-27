import { MAIL_AUTH_UNAVAILABLE, trimEndChars } from "@plainva/core";
import type { MailboxInfo, RawImapEnvelope, RawImapEnvelopePage, RawImapMessage } from "../types";
import type { AppendDraftArgs, FetchedAttachment, ImapCreds } from "../transport";
import { LineSocket } from "./socket";
import { decodeHeaderBlock, decodeWords, headerAddresses, headerDate, fieldMailboxes, parseHeaders, parseMessage, previewFromBodyPrefix, shownSender, uncertainFields } from "./mime";
import { bytesToBase64, decodeImapUtf7, mailboxRoles } from "../mailOut";
import { imapXoauth2Refusal, xoauth2Payload } from "./xoauth2";
import { validatedUids, type ImapBulkArgs, type ImapBulkResult } from "../bulkActions";
import { bodyStructureAttachments } from "./bodyStructure";

/**
 * IMAP over a raw socket (mail feinplan G2) — written once in shared code so
 * Android and iOS run the identical protocol. The native side only opens the
 * socket; everything here is plain TypeScript and testable against a scripted
 * fake server.
 *
 * Scope on purpose: exactly the commands the app already uses (the desktop
 * Rust surface), no more. A small client for known commands is easier to audit
 * than a general-purpose library, which is why we build rather than pull one in.
 *
 * The socket transport serializes operations through its existing session pool.
 */

const CRLF = "\r\n";

/** Marks where a counted literal was spliced out of a response line. Written
 *  as an escape on purpose: a raw control byte in a source file once made
 *  three files binary to git here. */
const LITERAL_MARK = "\u0001";
const LITERAL_MARK_RE = new RegExp(LITERAL_MARK, "g");

/**
 * Body bytes taken along per message for the list preview (B3). Enough to get
 * past a part header block into the actual words, small enough that a 30-row
 * page stays a mobile-sized request.
 */
const PREVIEW_BYTES = 1024;

/** Mailbox names travel in modified UTF-7 (RFC 3501 §5.1.3). */
export function encodeImapUtf7(name: string): string {
  let out = "";
  let buf = "";
  const flush = () => {
    if (!buf) return;
    const bytes: number[] = [];
    for (const ch of buf) {
      const cp = ch.codePointAt(0)!;
      if (cp > 0xffff) {
        const v = cp - 0x10000;
        bytes.push(0xd8 | ((v >> 18) & 0x03), (v >> 10) & 0xff, 0xdc | ((v >> 8) & 0x03), v & 0xff);
      } else {
        bytes.push(cp >> 8, cp & 0xff);
      }
    }
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    out += "&" + trimEndChars(btoa(bin), "=").replace(/\//g, ",") + "-";
    buf = "";
  };
  for (const ch of name) {
    const cp = ch.codePointAt(0)!;
    if (ch === "&") {
      flush();
      out += "&-";
    } else if (cp >= 0x20 && cp <= 0x7e) {
      flush();
      out += ch;
    } else {
      buf += ch;
    }
  }
  flush();
  return out;
}

/** What `.` does not match and `$` without `m` cannot pass. */
const LINE_TERMINATORS = "\n\r\u2028\u2029";
const SPACE = /\s/;

/**
 * The rest of a response line after blanks: `\s*(.*)$` (`least` 0) or
 * `\s+(.+)$` (`least` 1) from `from`. Those patterns tried every split of the
 * blank run again when the line did not end there — quadratic in the run of a
 * line a server writes (plan Befunde 24.09., E6). The greedy blanks give one
 * back only where `.+` would otherwise be empty.
 */
function lineRest(line: string, from: number, least: 0 | 1): string | undefined {
  let end = from;
  while (end < line.length && SPACE.test(line[end])) end++;
  const start = Math.min(end, line.length - least);
  if (start - from < least) return undefined;
  for (let i = start; i < line.length; i++) if (LINE_TERMINATORS.includes(line[i])) return undefined;
  return line.slice(start);
}

/** Up to the delimiter the LIST pattern has one way to match; the name is `lineRest`'s. */
const LIST_HEAD = /^\*\s+LIST\s+\(([^)]*)\)\s+(NIL|"[^"]*")/i;

/**
 * An untagged LIST response as flags, delimiter token and mailbox name — the
 * groups of `/^\*\s+LIST\s+\(([^)]*)\)\s+(NIL|"[^"]*")\s+(.+)$/i`.
 */
export function imapListFields(line: string): [flags: string, delimiter: string, name: string] | undefined {
  const head = LIST_HEAD.exec(line);
  const name = head ? lineRest(line, head[0].length, 1) : undefined;
  return head && name !== undefined ? [head[1], head[2], name] : undefined;
}

const SEARCH_HEAD = /^\*\s+SEARCH/i;

/** The UID list of an untagged SEARCH response — the group of `/^\*\s+SEARCH\s*(.*)$/i`. */
export function imapSearchText(line: string): string | undefined {
  const head = SEARCH_HEAD.exec(line);
  return head ? lineRest(line, head[0].length, 0) : undefined;
}

/** Quotes a string for an IMAP command argument. */
export function quoteImapString(s: string): string {
  if (/[\r\n\0]/.test(s)) throw new Error("Invalid IMAP argument");
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

interface Response {
  /** Untagged lines, literals already inlined as `{n}` + the payload below. */
  lines: string[];
  /**
   * Literal payloads in the order they appeared — the BYTES the server sent
   * (finding 2026-10-09). A literal is a message, a header block or a stretch
   * of a body: what its bytes say is for the reader of that literal to decide,
   * part by part, and the raw message is handed on without being read at all.
   * Turned into UTF-8 text here, an 8-bit mail lost its umlauts and the raw
   * copy stopped being the original.
   */
  literals: Uint8Array[];
  ok: boolean;
  /** The tagged answer was BAD: a protocol answer, never a refused sign-in. */
  bad?: boolean;
  text: string;
}

/** What the list shows of a message, in ONE request: see `fetchEnvelopes`. */
const ENVELOPE_ITEMS = `(UID FLAGS BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (SUBJECT FROM DATE MESSAGE-ID IN-REPLY-TO REFERENCES CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.${PREVIEW_BYTES}>)`;
const FETCH_LINE = /^\*\s+(\d+)\s+FETCH/i;
/** An answer telling that sequence numbers moved: a message left the mailbox (RFC 3501 §7.4.1, RFC 7162 VANISHED). */
const EXPUNGE_LINE = /^\*\s+(?:\d+\s+EXPUNGE|VANISHED)\b/i;

export class ImapConnection {
  private tag = 0;
  /**
   * The epoch of the selected mailbox, `0` where the server names none: RFC
   * 3501 never uses 0, so `0` stands for "the server names none" on both shells
   * (`epoch_of` in `apps/desktop/src-tauri/src/mail_imap.rs`).
   */
  private uidValidity = 0;
  /**
   * Set when an answer since the last EXAMINE told of an expunge: from then on
   * a sequence number read earlier may name another message. A page read by
   * sequence numbers (`pageEnvelopes`) is only taken while this is false.
   */
  sequenceMoved = false;

  private constructor(private readonly sock: LineSocket) {}

  static async connect(creds: ImapCreds, timeoutMs = 30_000): Promise<ImapConnection> {
    // 993 is implicit TLS; anything else starts in the clear and upgrades with
    // STARTTLS (143, and the Proton Bridge on 1143) — same rule as the desktop.
    const implicitTls = creds.port === 993;
    const sock = await LineSocket.connect(creds.host, creds.port, implicitTls, timeoutMs);
    const conn = new ImapConnection(sock);
    const greeting = await sock.readLine();
    if (!/^\*\s+(OK|PREAUTH)/i.test(greeting)) {
      await sock.close();
      throw new Error(`mail server refused the connection: ${greeting}`);
    }
    if (!implicitTls) {
      const res = await conn.command("STARTTLS");
      if (!res.ok) {
        await sock.close();
        throw new Error("the mail server does not offer STARTTLS on this port");
      }
      await sock.startTls();
    }
    const login = creds.auth === "xoauth2"
      ? await conn.authenticateOAuth(creds.user, creds.pass).catch(async error => { await sock.close(); throw error; })
      : await conn.command(`LOGIN ${quoteImapString(creds.user)} ${quoteImapString(creds.pass)}`);
    if (!login.ok) {
      await sock.close();
      throw new Error(creds.auth === "xoauth2" ? imapXoauth2Refusal(login) : login.text || "login rejected by the mail server");
    }
    return conn;
  }

  private async authenticateOAuth(user: string, accessToken: string): Promise<Response> {
    const payload = xoauth2Payload(user, accessToken);
    const capability = await this.command("CAPABILITY");
    if (!capability.ok || !capability.lines.some(line => /\bAUTH=XOAUTH2\b/i.test(line))) {
      throw new Error("The mail server does not support XOAUTH2");
    }
    // Use the continuation form; SASL-IR is optional. A second challenge is an
    // OAuth error and must receive an empty response before the tagged failure.
    const tag = `a${++this.tag}`;
    await this.sock.writeText(`${tag} AUTHENTICATE XOAUTH2${CRLF}`);
    let challenges = 0;
    const result = await this.readResponse(tag, async () => {
      // A third challenge is no refusal of the sign-in, only a server off script.
      if (++challenges > 2) throw new Error(`${MAIL_AUTH_UNAVAILABLE}: unexpected challenge`);
      await this.sock.writeText((challenges === 1 ? payload : "") + CRLF);
    });
    return challenges === 1 ? result : { ...result, ok: false };
  }

  async close(): Promise<void> {
    await this.command("LOGOUT").catch(() => undefined);
    await this.sock.close();
  }

  /**
   * The cheapest possible round trip (findings round P7.3). The session pool
   * asks this before reusing a pooled connection: a server that dropped the idle
   * socket has to be discovered HERE, not mid-FETCH. Never throws — an
   * unreachable server is simply not healthy.
   */
  async noop(): Promise<boolean> {
    try {
      const res = await this.command("NOOP");
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Sends a command and reads until its tagged completion. */
  async command(cmd: string, literal?: Uint8Array): Promise<Response> {
    if (/[\r\n\0]/.test(cmd)) throw new Error("Invalid IMAP command");
    const tag = `a${++this.tag}`;
    await this.sock.writeText(`${tag} ${cmd}${CRLF}`);
    if (literal) {
      // The server answers "+ go ahead" before the payload.
      const cont = await this.sock.readLine();
      if (!cont.startsWith("+")) throw new Error(`server rejected the upload: ${cont}`);
      await this.sock.writeBytes(literal);
      await this.sock.writeText(CRLF);
    }
    return this.readResponse(tag);
  }

  private async readResponse(tag: string, continuation?: () => Promise<void>): Promise<Response> {
    const lines: string[] = [];
    const literals: Uint8Array[] = [];
    for (;;) {
      let line = await this.sock.readLine();
      if (line.startsWith("+") && continuation) { await continuation(); continue; }
      // Inline any counted literal that terminates the line.
      let m = /\{(\d+)\}$/.exec(line);
      while (m) {
        literals.push(await this.sock.readBytes(Number(m[1])));
        const rest = await this.sock.readLine();
        line = line + LITERAL_MARK + rest; // marker: a literal was spliced here
        m = /\{(\d+)\}$/.exec(line);
      }
      if (line.startsWith(tag + " ")) {
        const rest = line.slice(tag.length + 1);
        if (lines.some((l) => EXPUNGE_LINE.test(l))) this.sequenceMoved = true;
        const ok = /^OK\b/i.test(rest);
        return { lines, literals, ok, bad: /^BAD\b/i.test(rest), text: rest.replace(/^(OK|NO|BAD)\s*/i, "") };
      }
      lines.push(line);
    }
  }

  /** LIST → the mailbox list with delimiter and role (stated, else guessed). */
  async listMailboxes(): Promise<MailboxInfo[]> {
    const res = await this.command('LIST "" "*"');
    if (!res.ok) throw new Error(res.text || "could not list the mailboxes");
    const out: Array<{ name: string; delimiter?: string; attributes: string[] }> = [];
    for (const line of res.lines) {
      // * LIST (\HasNoChildren \Junk) "/" "[Gmail]/Spam"
      const m = imapListFields(line.replace(LITERAL_MARK_RE, ""));
      if (!m) continue;
      const flags = m[0].toLowerCase();
      if (flags.includes("\\noselect")) continue;
      const delimiter = m[1] === "NIL" ? undefined : m[1].slice(1, -1);
      let rawName = m[2].trim();
      if (rawName.startsWith('"') && rawName.endsWith('"')) rawName = rawName.slice(1, -1);
      const name = decodeImapUtf7(rawName);
      out.push({ name, delimiter, attributes: flags.split(" ").filter(Boolean) });
    }
    // The server's special-use attributes first, the name second (M2): the
    // name list knows a dozen languages, the attribute is the server's word.
    return mailboxRoles(out);
  }

  /** EXAMINE (read-only) → message count and unseen count. */
  async examine(mailbox: string): Promise<{ exists: number; uidValidity: number }> {
    const res = await this.command(`EXAMINE ${quoteImapString(encodeImapUtf7(mailbox))}`);
    // A new selection numbers the mailbox afresh (RFC 3501 §6.3.1).
    this.sequenceMoved = false;
    if (!res.ok) throw new Error(res.text || `could not open ${mailbox}`);
    let exists = 0;
    let uidValidity = 0;
    for (const line of res.lines) {
      const e = /^\*\s+(\d+)\s+EXISTS/i.exec(line);
      if (e) exists = Number(e[1]);
      const v = /UIDVALIDITY\s+(\d+)/i.exec(line);
      if (v) uidValidity = Number(v[1]);
    }
    this.uidValidity = uidValidity;
    return { exists, uidValidity };
  }

  /** SELECT (read-write) → the mailbox's epoch, `0` where the server names none. */
  async select(mailbox: string): Promise<number> {
    const res = await this.command(`SELECT ${quoteImapString(encodeImapUtf7(mailbox))}`);
    if (!res.ok) throw new Error(res.text || `could not open ${mailbox}`);
    this.uidValidity = Number(/UIDVALIDITY\s+(\d+)/i.exec(res.lines.join(" "))?.[1]) || 0;
    return this.uidValidity;
  }

  async searchUids(criteria: string): Promise<number[]> {
    const res = await this.command(`UID SEARCH ${criteria}`);
    if (!res.ok) throw new Error("The mail server could not complete the search");
    for (const line of res.lines) {
      const uids = imapSearchText(line);
      if (uids !== undefined) {
        return uids
          .split(/\s+/)
          .filter(Boolean)
          .map(Number)
          .filter((n) => Number.isFinite(n));
      }
    }
    return [];
  }

  /**
   * Envelopes for a set of UIDs. Uses HEADER.FIELDS rather than the ENVELOPE
   * response: the payload is a normal header block, so the shared MIME header
   * parser handles encoded words and folding instead of a second, IMAP-shaped
   * parser doing the same job slightly differently.
   *
   * The same FETCH also takes the first {@link PREVIEW_BYTES} of the body, so
   * the mobile list can show an opening line (device report B3) without a
   * second roundtrip. Two body sections mean TWO literals per FETCH line, which
   * is why the parsing below walks the segments a literal was spliced into
   * instead of assuming one per line — and why each segment is classified by
   * the section it names rather than by position: nothing obliges a server to
   * answer in the order we asked. CONTENT-TYPE and CONTENT-TRANSFER-ENCODING
   * ride along for that opening line: the first bytes of a body do not say
   * what charset they are in or how they are encoded.
   */
  async fetchEnvelopes(uids: number[]): Promise<RawImapEnvelope[]> {
    if (uids.length === 0) return [];
    const res = await this.command(`UID FETCH ${uids.join(",")} ${ENVELOPE_ITEMS}`);
    if (!res.ok) throw new Error(res.text || "could not read the message list");
    return this.envelopesOf(res);
  }

  /**
   * The envelopes of the messages `lo..hi` by SEQUENCE number (plan
   * `mail-abruf`), each with its sequence number; null when the server said
   * no (RFC 2180 §4.1.2: a message another client expunged may be refused).
   */
  async fetchEnvelopesBySequence(lo: number, hi: number): Promise<Array<{ seq: number; envelope: RawImapEnvelope }> | null> {
    const res = await this.command(`FETCH ${lo}:${hi} ${ENVELOPE_ITEMS}`);
    if (!res.ok) return null;
    const envelopes = this.envelopesOf(res);
    const seqs = res.lines.filter((l) => FETCH_LINE.test(l) && /UID\s+\d+/i.test(l)).map((l) => Number(FETCH_LINE.exec(l)?.[1]));
    if (seqs.length !== envelopes.length) return null;
    return envelopes.map((envelope, i) => ({ seq: seqs[i], envelope }));
  }

  /**
   * `FETCH lo:hi (UID)`: the UID of each message in `lo..hi`, by sequence
   * number; null when the server said no. A number left out stays out.
   */
  async uidsBySequence(lo: number, hi: number): Promise<Map<number, number> | null> {
    const res = await this.command(`FETCH ${lo}:${hi} (UID)`);
    if (!res.ok) return null;
    const out = new Map<number, number>();
    for (const line of res.lines) {
      const seq = FETCH_LINE.exec(line);
      const uid = /UID\s+(\d+)/i.exec(line);
      if (seq && uid) out.set(Number(seq[1]), Number(uid[1]));
    }
    return out;
  }

  /** How many messages are unread: a SEARCH by sequence number, which an expunge may not interrupt (RFC 3501 §7.4.1). */
  async countUnseen(): Promise<number> {
    const res = await this.command("SEARCH UNSEEN");
    if (!res.ok) throw new Error("The mail server could not complete the search");
    for (const line of res.lines) {
      const hits = imapSearchText(line);
      if (hits !== undefined) return hits.split(/\s+/).filter(Boolean).length;
    }
    return 0;
  }

  private envelopesOf(res: Response): RawImapEnvelope[] {
    const out: RawImapEnvelope[] = [];
    let li = 0;
    for (const line of res.lines) {
      if (!FETCH_LINE.test(line)) continue;
      const segments = line.split(LITERAL_MARK);
      // One literal per splice point; the LAST segment carries no literal.
      const taken = res.literals.slice(li, li + segments.length - 1);
      li += segments.length - 1;
      let header: Uint8Array = new Uint8Array(0);
      let bodyPrefix: Uint8Array = new Uint8Array(0);
      for (let i = 0; i < taken.length; i++) {
        if (/BODY\[TEXT\]/i.test(segments[i])) bodyPrefix = taken[i];
        else if (/HEADER/i.test(segments[i])) header = taken[i];
      }
      const uidM = /UID\s+(\d+)/i.exec(line);
      if (!uidM) continue;
      const flags = (/FLAGS\s+\(([^)]*)\)/i.exec(line)?.[1] ?? "").toLowerCase();
      // The same reading of raw header bytes as an opened message gets
      // (`parseMessage`), so a subject is spelled alike in the list and above it.
      const block = decodeHeaderBlock(header);
      const h = parseHeaders(block);
      out.push({
        uid: Number(uidM[1]),
        uidValidity: this.uidValidity,
        hasAttachments: bodyStructureAttachments(line),
        subject: decodeWords(h.get("subject") ?? ""),
        // No sender where the field is not certain (`shownSender`); the list reads the lines the server picked out.
        from: shownSender(h, uncertainFields(block)),
        dateTs: headerDate(h.get("date")),
        seen: flags.includes("\\seen"),
        flagged: flags.includes("\\flagged"),
        // The body's first bytes say nothing about themselves: the message's
        // own type and transfer encoding come along in the header fields.
        preview: previewFromBodyPrefix(bodyPrefix, undefined, h),
        // Raw header text; `mailClient` runs the shared normaliser (P9.1).
        messageId: h.get("message-id") ?? undefined,
        inReplyTo: h.get("in-reply-to") ?? undefined,
        references: h.get("references") ?? undefined,
      });
    }
    return out;
  }

  /**
   * One full message (raw RFC 822), parsed into the shared shape.
   *
   * It carries the epoch of the mailbox it was read in, like an envelope does:
   * a UID names a message only within one epoch. Without it a forward made
   * from this message could not be refused once the mailbox was renumbered —
   * the same UID would fetch another message's files and attach them. The
   * desktop's client has always said it; this one did not until 2026-10.
   */
  async fetchMessage(uid: number): Promise<RawImapMessage> {
    const raw = await this.fetchRaw(uid);
    const parsed = parseMessage(raw);
    const h = parsed.headers;
    return {
      uid,
      uidValidity: this.uidValidity,
      subject: decodeWords(h.get("subject") ?? ""),
      from: shownSender(h, parsed.uncertain),
      // An uncertain `To` shows nothing, as on the desktop (`headAsThePhoneReadsIt`).
      to: parsed.uncertain.has("to") ? "" : headerAddresses(h.get("to")),
      // What a reply goes to: the mailboxes, read from the header as sent (`fieldMailboxes`), never the text above;
      // a field written twice gives none.
      fromList: fieldMailboxes(h, parsed.uncertain, "from") ?? [],
      toList: fieldMailboxes(h, parsed.uncertain, "to") ?? [],
      dateTs: headerDate(h.get("date")),
      text: parsed.text,
      html: parsed.html,
      attachments: parsed.attachments,
      providerMessageId: h.get("message-id") ?? undefined,
      // The unsubscribe way the sender offers, as written (unfolded): the
      // shared core reads the routes out of it, as for the desktop's client
      // and for Graph. This client never handed it on (finding 2026-10-29).
      listUnsubscribe: h.get("list-unsubscribe") || undefined,
      listUnsubscribePost: h.get("list-unsubscribe-post") || undefined,
      // Where a reply goes, where the mail names it: its mailboxes, read as From's are (absent without the header).
      ...(h.has("reply-to") || parsed.uncertain.has("reply-to") ? { replyToList: fieldMailboxes(h, parsed.uncertain, "reply-to") ?? [] } : {}),
    };
  }

  /** The raw RFC 822 message — the bytes the server holds, unread. */
  async fetchRaw(uid: number): Promise<Uint8Array> {
    const res = await this.command(`UID FETCH ${uid} (BODY.PEEK[])`);
    if (!res.ok || res.literals.length === 0) throw new Error(res.text || "could not read the message");
    return res.literals[0];
  }

  /**
   * Every attachment the caller names, out of ONE fetch of the message.
   *
   * Asked file by file, each attachment cost the whole message again. In the
   * order asked, each once; an index the message does not have is absent from
   * the answer, so a file that is not there does not take the others with it.
   */
  async fetchAttachments(uid: number, indexes: readonly number[]): Promise<FetchedAttachment[]> {
    const raw = await this.fetchRaw(uid);
    const parts = parseMessage(raw).parts;
    const found: FetchedAttachment[] = [];
    for (const index of indexes) {
      if (found.some((f) => f.index === index)) continue;
      const part = parts.find((p) => p.index === index);
      if (part?.bytes) found.push({ index, contentBase64: bytesToBase64(part.bytes) });
    }
    return found;
  }

  async fetchAttachment(uid: number, index: number): Promise<string> {
    const [found] = await this.fetchAttachments(uid, [index]);
    if (!found) throw new Error("attachment not found");
    return found.contentBase64;
  }

  async store(uid: number, flag: string, on: boolean): Promise<void> {
    const res = await this.command(`UID STORE ${uid} ${on ? "+" : "-"}FLAGS (${flag})`);
    if (!res.ok) throw new Error(res.text || "could not change the message flags");
  }

  /** Creates a mailbox and subscribes it. Subscribing is best-effort: not every
   * server does it on CREATE, and an unsubscribed folder is invisible in clients
   * that list by subscription — but the folder exists either way. */
  async create(name: string): Promise<void> {
    const res = await this.command(`CREATE ${quoteImapString(encodeImapUtf7(name))}`);
    if (!res.ok) throw new Error(res.text || "could not create the mailbox");
    await this.command(`SUBSCRIBE ${quoteImapString(encodeImapUtf7(name))}`);
  }

  async move(uid: number, target: string): Promise<void> {
    const capabilities = await this.command("CAPABILITY");
    if (!capabilities.ok || !/\bMOVE\b/i.test(capabilities.lines.join(" "))) throw new Error("MAIL_BULK_UNSUPPORTED");
    const moved = await this.command(`UID MOVE ${uid} ${quoteImapString(encodeImapUtf7(target))}`);
    if (!moved.ok) throw new Error("The mail server did not confirm the move");
  }

  async expunge(uid: number): Promise<void> {
    validatedUids([uid]);
    const res = await this.command(`UID EXPUNGE ${uid}`);
    if (!res.ok) throw new Error("The mail server did not confirm the deletion");
  }

  /** Exactly one bounded set; a rejected or disconnected MOVE is never
   * followed by COPY, which could duplicate messages already moved by the server. */
  async bulkAction(args: ImapBulkArgs): Promise<ImapBulkResult[]> {
    const uids = validatedUids(args.uids);
    if (!uids.length) return [];
    const result = new Map<number, ImapBulkResult>();
    let started = false;
    const flagsFor = async (set: number[]) => {
      const response = await this.command(`UID FETCH ${set.join(",")} (UID FLAGS)`);
      if (!response.ok) throw new Error("Could not verify message flags");
      const flags = new Map<number, string>();
      for (const line of response.lines) {
        const uid = /\bUID\s+(\d+)/i.exec(line);
        const found = /\bFLAGS\s+\(([^)]*)\)/i.exec(line);
        if (uid && found) flags.set(Number(uid[1]), found[1].toLowerCase());
      }
      return flags;
    };
    try {
      await this.select(args.mailbox);
      if (args.uidValidity !== this.uidValidity) return uids.map(uid => ({ uid, status: "failed", reason: "changed" }));
      const capability = await this.command("CAPABILITY");
      const caps = capability.lines.join(" ");
      const action = args.action;
      if (!capability.ok || (action.kind === "move" && !/\bMOVE\b/i.test(caps)) || (action.kind === "delete" && !/\bUIDPLUS\b/i.test(caps))) return uids.map(uid => ({ uid, status: "failed", reason: "unsupported" }));
      const before = await flagsFor(uids);
      const present = uids.filter(uid => before.has(uid));
      for (const uid of uids) if (!before.has(uid)) result.set(uid, { uid, status: "failed", reason: "missing" });
      if (!present.length) return uids.map(uid => result.get(uid)!);
      const set = present.join(",");
      let command: string;
      if (action.kind === "move") {
        if (action.target === args.mailbox) return uids.map(uid => result.get(uid) ?? { uid, status: "done" });
        command = `UID MOVE ${set} ${quoteImapString(encodeImapUtf7(action.target))}`;
      } else command = `UID STORE ${set} ${action.kind === "delete" || action.value ? "+" : "-"}FLAGS (\\${action.kind === "delete" ? "Deleted" : action.kind === "seen" ? "Seen" : "Flagged"})`;
      started = true;
      let response = await this.command(command);
      if (action.kind === "delete" && response.ok) response = await this.command(`UID EXPUNGE ${set}`);
      const after = await flagsFor(present);
      for (const uid of present) {
        const flags = after.get(uid);
        const applied = action.kind === "seen" || action.kind === "flagged"
          ? flags !== undefined && flags.includes(action.kind === "seen" ? "\\seen" : "\\flagged") === action.value
          : response.ok && flags === undefined;
        result.set(uid, applied ? { uid, status: "done" } : { uid, status: action.kind === "move" || action.kind === "delete" ? "uncertain" : "failed", reason: "rejected" });
      }
    } catch {
      for (const uid of uids) if (!result.has(uid)) result.set(uid, { uid, status: started ? "uncertain" : "failed", reason: "connection" });
    }
    return uids.map(uid => result.get(uid)!);
  }

  async append(args: AppendDraftArgs, mime: Uint8Array): Promise<void> {
    const res = await this.command(
      `APPEND ${quoteImapString(encodeImapUtf7(args.mailbox))} (\\Draft \\Seen) {${mime.length}}`,
      mime,
    );
    if (!res.ok) throw new Error(res.text || "could not store the draft");
  }
}

/**
 * How far a later page's first look reaches past the place the list says the
 * boundary sat, each way; doubled with every further look.
 */
const PAGE_MARGIN = 20;
/** Looks for a later page's boundary before the page is read the old way. */
const MAX_LOOKS = 8;

/**
 * Page of envelopes, newest first — the shape the shared client expects.
 *
 * Without `UID SEARCH ALL` (plan `mail-abruf`, 2026-12-18): in a mailbox the
 * UIDs rise with the sequence numbers (RFC 3501 §2.3.1.1), so the newest
 * `limit` messages are the sequence range at the top, which EXAMINE's count
 * names, and the newest below `beforeUid` are the range just below the first
 * message whose UID reaches it. That boundary is found with `FETCH (UID)` over
 * a short stretch around the place the list's own length says it sat. Every
 * command after EXAMINE goes by sequence number, which an expunge may not
 * interrupt (RFC 3501 §7.4.1): the numbers read stay the numbers of the same
 * messages. Anything else — an expunge told anyway, a refused or partial
 * answer, a boundary not found in `MAX_LOOKS` — reads the page the old way:
 * every UID of the mailbox, the same answer as before.
 */
export async function pageEnvelopes(
  conn: ImapConnection,
  mailbox: string,
  offset: number,
  limit: number,
  beforeUid?: number,
): Promise<RawImapEnvelopePage> {
  const { exists } = await conn.examine(mailbox);
  const unseen = await conn.countUnseen();
  const range = beforeUid ? await rangeBelow(conn, exists, beforeUid, limit, offset) : topRange(exists, offset, limit);
  if (range && !conn.sequenceMoved) {
    if (range.lo > range.hi) return { total: exists, unseen, messages: [], ended: true };
    const read = (await conn.fetchEnvelopesBySequence(range.lo, range.hi))?.sort((a, b) => a.seq - b.seq);
    const uids = read?.map((r) => r.envelope.uid) ?? [];
    // A server that moves the numbers without telling (a breach of RFC 3501 §7.4.1) could hand back rows of the
    // page above; a row at or over `beforeUid` sends the page the old way (review of `mail-abruf`, F1).
    const allBelow = !beforeUid || uids.every((uid) => uid < beforeUid);
    if (read && !conn.sequenceMoved && sameStretch(read.map((r) => r.seq), range.lo, range.hi) && rising(uids) && allBelow) {
      // The range reached sequence 1: nothing lies below it.
      return { total: exists, unseen, messages: read.map((r) => r.envelope).reverse(), ended: range.lo === 1 };
    }
  }
  return pageTheOldWay(conn, offset, limit, unseen, beforeUid);
}

/** The page from every UID of the mailbox: the way it was read until 2026-12. */
async function pageTheOldWay(conn: ImapConnection, offset: number, limit: number, unseen: number, beforeUid?: number): Promise<RawImapEnvelopePage> {
  const all = await conn.searchUids("ALL");
  const desc = all.slice().sort((a, b) => b - a);
  const from = beforeUid ? desc.filter((u) => u < beforeUid) : desc.slice(offset);
  const messages = await conn.fetchEnvelopes(from.slice(0, limit));
  messages.sort((a, b) => b.uid - a.uid);
  // Ended by what the search found below, never by how many the fetch returned (H2).
  return { total: all.length, unseen, messages, ended: from.length <= limit };
}

interface SeqRange {
  lo: number;
  hi: number;
}

/** The first page and any page by offset: the `limit` messages below the `offset` newest. An empty range is `lo > hi`. */
function topRange(exists: number, offset: number, limit: number): SeqRange {
  const hi = exists - Math.max(0, offset);
  if (hi < 1 || limit <= 0) return { lo: 1, hi: 0 };
  return { lo: Math.max(1, hi - limit + 1), hi };
}

/**
 * The `limit` newest messages below `beforeUid`, as a sequence range; null when
 * the boundary could not be placed. `offset` (the rows the list holds) says
 * where the boundary sat when the page above was read.
 */
async function rangeBelow(conn: ImapConnection, exists: number, beforeUid: number, limit: number, offset: number): Promise<SeqRange | null> {
  const below = await countBelow(conn, exists, beforeUid, offset);
  if (below === null) return null;
  if (below < 1 || limit <= 0) return { lo: 1, hi: 0 };
  return { lo: Math.max(1, below - limit + 1), hi: below };
}

/** How many messages have a UID below `beforeUid`, or null. */
async function countBelow(conn: ImapConnection, exists: number, beforeUid: number, offset: number): Promise<number | null> {
  if (exists < 1) return 0;
  // What the looks so far proved: up to `under` every UID is below, from `over` on none is.
  let under = 0;
  let over = exists + 1;
  const guess = Math.min(exists, Math.max(0, exists - Math.max(0, offset)));
  let step = PAGE_MARGIN;
  let lo = guess - step + 1;
  let hi = guess + step;
  for (let look = 0; look < MAX_LOOKS; look++) {
    lo = Math.max(lo, under + 1);
    hi = Math.min(hi, over - 1);
    if (lo > hi) return under;
    // An expunge told here stays in `sequenceMoved`: `pageEnvelopes` reads it before it takes the page.
    const uids = await conn.uidsBySequence(lo, hi);
    if (!uids) return null;
    const stretch: number[] = [];
    for (let seq = lo; seq <= hi; seq++) {
      const uid = uids.get(seq);
      if (uid === undefined) return null;
      stretch.push(uid);
    }
    if (uids.size !== stretch.length || !rising(stretch)) return null;
    step *= 2;
    if (stretch[stretch.length - 1] < beforeUid) {
      // Every message here lies below: the boundary is higher up.
      under = hi;
      lo = hi + 1;
      hi = hi + step;
    } else if (stretch[0] >= beforeUid) {
      // Every message here lies at or above: the boundary is further down.
      over = lo;
      hi = lo - 1;
      lo = lo - step;
    } else {
      return lo - 1 + stretch.filter((uid) => uid < beforeUid).length;
    }
    if (over === under + 1) return under;
  }
  return null;
}

function rising(uids: readonly number[]): boolean {
  for (let i = 1; i < uids.length; i++) if (uids[i] <= uids[i - 1]) return false;
  return true;
}

function sameStretch(seqs: readonly number[], lo: number, hi: number): boolean {
  return seqs.length === hi - lo + 1 && seqs.every((seq, i) => seq === lo + i);
}
