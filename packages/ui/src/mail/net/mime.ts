import { htmlToPlainText } from "@plainva/core";
import type { MailAddress, MailAttachmentInfo } from "../types";
import { parseAddressList } from "../addressList";
import { decoderOrUtf8 } from "./charsets";
import { readHeaderBlock } from "./headerLines";

/**
 * The MIME reading side of the mobile mail client (mail feinplan G2).
 *
 * The desktop gets parsed messages back from Rust; on mobile the raw RFC 822
 * bytes come off the socket, so the parsing happens here — once, in shared
 * code, rather than twice in Java and Swift.
 *
 * A message is BYTES until a part says what they mean (finding 2026-10-09).
 * Its structure — header lines, boundaries, transfer encodings — is ASCII, and
 * is read from a string that holds one character per byte (`wireOf`); what a
 * part's bytes say is decided last, by the charset the part declares. The IMAP
 * client used to turn a whole message into UTF-8 text before any of this ran:
 * an 8-bit body came out with a replacement character for every umlaut, and an
 * 8-bit attachment as different bytes.
 */

export interface ParsedPart {
  mime: string;
  name: string | null;
  disposition: string | null;
  /** Decoded text for a text/* part that is not attached as a file. */
  text: string | null;
  /** The bytes of a file of the message (`isMessageFile`): with the transfer encoding taken off, nothing else. */
  bytes: Uint8Array | null;
  /** 1-based index among the parts a user would call an attachment. */
  index: number;
}

export interface ParsedMessage {
  headers: Map<string, string>;
  /** The header fields that are not certain (`uncertainFields`): written more than once, or read otherwise by a lenient reader; `headers` keeps the first of each. */
  uncertain: ReadonlySet<string>;
  text: string | null;
  html: string | null;
  attachments: MailAttachmentInfo[];
  parts: ParsedPart[];
}

/** The decoder of a charset as a mail names it (`charsets.ts`), UTF-8 for a name nobody knows. */
const dec = (label: string) => decoderOrUtf8(label);

/**
 * A message in the form its structure is read in: one character per byte. A
 * string stands for its UTF-8 bytes — what a message built here is sent as.
 */
function wireOf(raw: Uint8Array | string): string {
  const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
  let wire = "";
  for (let i = 0; i < bytes.length; i += 0x8000) wire += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return wire;
}

/** The bytes a stretch of `wireOf` stands for. */
function wireBytes(wire: string): Uint8Array {
  const out = new Uint8Array(wire.length);
  for (let i = 0; i < wire.length; i++) out[i] = wire.charCodeAt(i) & 0xff;
  return out;
}

/** Without a UTF-8 sequence that a cut-off prefix left unfinished at its end. */
function withoutCutSequence(bytes: Uint8Array): Uint8Array {
  let lead = bytes.length - 1;
  while (lead >= 0 && bytes.length - lead < 4 && (bytes[lead] & 0xc0) === 0x80) lead--;
  if (lead < 0) return bytes;
  const length = bytes[lead] >= 0xf0 ? 4 : bytes[lead] >= 0xe0 ? 3 : bytes[lead] >= 0xc0 ? 2 : 1;
  return bytes.length - lead < length ? bytes.subarray(0, lead) : bytes;
}

/**
 * A header block off the wire as text, for `parseHeaders`. Headers are ASCII by
 * rule; one written in raw 8 bit is read as UTF-8 (RFC 6532), and a byte that
 * is not UTF-8 becomes a replacement mark. That is how the desktop's parser
 * reads it, too — nothing is guessed here that the other shell does not guess.
 */
export function decodeHeaderBlock(bytes: Uint8Array): string {
  // A byte-order mark in front stays: a decoder would drop it, and the first line would then read as a field that
  // the desktop's reader, which reads the bytes, does not take for one (`headerLines.ts`).
  const mark = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return (mark ? "\ufeff" : "") + dec("utf-8").decode(mark ? bytes.subarray(3) : bytes);
}

/**
 * A header block in `wireOf` form as a map. The block becomes text before it
 * is parsed: trimming a value while it is still bytes would cut a UTF-8
 * sequence that ends in 0xA0.
 */
function headersOf(block: string): Map<string, string> {
  return parseHeaders(decodeHeaderBlock(wireBytes(block)));
}

/**
 * Splits a raw message, or one part of it, into its header block and body, by the rule both shells read a header
 * with (`readHeaderBlock` in `headerLines.ts`): the header ends at the first line made of nothing but SP, TAB, CR and
 * FF, where the desktop's mail-parser ends it.
 *
 * A block that BEGINS with such a line has none (finding 2026-10-12). A part may be written that way (RFC 2046,
 * 5.1) and is plain text then. The first empty line used to be looked for anywhere in the block: the paragraph in
 * front of it was taken for the header and was missing from the text, and a text of one line was missing whole.
 * The desktop's parser reads such a part the same way; `mail_imap.rs` holds it with the messages
 * `imapClient.test.ts` holds this with. By the same rule, header lines a generator wrote behind such an empty line
 * are the part's text: the old search took them for its header, the desktop's parser never did. One exception: in
 * a multipart/digest such a part is an enclosed message (5.1.5) — `parseMessage` reads it so, as the desktop's
 * parser does.
 *
 * Where the header ends is decided by `readHeaderBlock` (`headerLines.ts`), the same rule as the desktop's: where
 * mail-parser 1.0.5 ends it (mail-kopf-feldname, 2026-12-21). A line of blanks under a field folds into it, as it
 * did here before (review mail-antwort-nachzug-2, F3: a mail whose subject was followed by such a line kept its
 * Reply-To and its text), and a line of blanks under no field, a line of carriage returns or a form feed ends the
 * header; `\r\r\n` used to be no end here, so a line of the text could read as a field of the header. An end that
 * is not a clean empty line (`\r\n` or `\n`) is no proof: a field named in the lines up to the next clean one,
 * by any reading, makes that field uncertain (`uncertainFields`), and an uncertain `From` shows no sender.
 */
export function splitHeaders(raw: string): { head: string; body: string } {
  const { head, body } = readHeaderBlock(raw);
  // The head without the line end of its last line, as it always was here (by hand: a pattern for the CRs before it
  // would run quadratic on a long run of CRs).
  let end = head.length;
  if (head.endsWith("\n")) {
    end--;
    while (end > 0 && head[end - 1] === "\r") end--;
  }
  return { head: head.slice(0, end), body };
}

/**
 * The names (lower case) of the fields of a header that are not certain: written more than once, or read a
 * different number of times by a lenient reader than by the rule (`readHeaderBlock`). `block` is the text from the
 * start of the header on, decoded (`decodeHeaderBlock`), as far as the count reads. Pure.
 */
export function uncertainFields(block: string): Set<string> {
  return readHeaderBlock(block).uncertain;
}

/**
 * The mailboxes of one address field of a header (`headerMailboxes`), the same rule in both shells: undefined where
 * the header has no such field, and NONE where the field is uncertain (`uncertainFields`): written more than once
 * (RFC 5322 allows one `From`, `To`, `Reply-To`), or read otherwise by a lenient reader. Which line a reply would
 * go to would then depend on the reader. A reply to such a mail has no recipient there, visibly. Pure.
 */
export function fieldMailboxes(headers: ReadonlyMap<string, string>, uncertain: ReadonlySet<string>, field: string): MailAddress[] | undefined {
  if (uncertain.has(field)) return [];
  return headers.has(field) ? headerMailboxes(headers.get(field)) : undefined;
}

/**
 * The sender a message shows, the same rule in both shells: the `From` field as written (`headerAddresses`), and
 * nothing where the field is uncertain (`uncertainFields`), so no reader shows a sender that another reading of the
 * same bytes would not give — the one a receiving server checked may be the other line. The surfaces show "Unknown
 * sender" for nothing (`senderOrUnknown`). Pure.
 */
export function shownSender(headers: ReadonlyMap<string, string>, uncertain: ReadonlySet<string>): string {
  return uncertain.has("from") ? "" : headerAddresses(headers.get("from"));
}

/** Header map with unfolded values, by the rule both shells share (`readHeaderBlock`); of a repeated field the first. */
export function parseHeaders(head: string): Map<string, string> {
  return readHeaderBlock(head).fields;
}

/** One encoded word: its charset (an RFC 2231 language cut off), its encoding, its data. */
const ENCODED_WORD = /=\?([^?*]+)(?:\*[^?]*)?\?([bBqQ])\?([^?]*)\?=/g;

/**
 * RFC 2047 encoded words in a header value ("=?utf-8?B?…?="), read as the
 * desktop's parser reads them (Fehlerliste 0.9.0 C7, review of 2026-11-16).
 *
 * Space between two encoded words is no part of the text (6.2): a long subject
 * folded between two words, or a Japanese one written as a word per phrase,
 * reads as one. Neighbouring words of one charset are joined as bytes before
 * they become text, so a character a generator split between two words — a
 * UTF-8 "é" — is one character again; ISO-2022-JP returns to ASCII at the end
 * of each word, so its words are read one by one and joined. Words read one
 * by one with the space between left a space and a replacement mark.
 */
export function decodeWords(value: string): string {
  let out = "";
  let at = 0;
  /** The bytes of the run of encoded words not yet written, and their charset. */
  let run: Uint8Array[] = [];
  let runCharset = "";
  const flush = (): void => {
    if (run.length === 0) return;
    if (/^iso-2022-/.test(runCharset)) {
      // A stateful charset: each word returns to ASCII at its end and opens
      // its own escape, so the words are decoded one by one and joined — two
      // escapes in a row would read as an error (WHATWG encoding).
      out += run.map((b) => dec(runCharset).decode(b)).join("");
      run = [];
      return;
    }
    const length = run.reduce((n, b) => n + b.length, 0);
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const b of run) {
      bytes.set(b, offset);
      offset += b.length;
    }
    out += dec(runCharset).decode(bytes);
    run = [];
  };
  for (const m of value.matchAll(ENCODED_WORD)) {
    const between = value.slice(at, m.index);
    const charset = m[1].toLowerCase();
    if (run.length > 0 && /^[ \t\r\n]*$/.test(between)) {
      // Space between two encoded words is dropped; a change of charset ends the run.
      if (charset !== runCharset) flush();
    } else {
      flush();
      out += between;
    }
    runCharset = charset;
    run.push(m[2].toLowerCase() === "b" ? base64Bytes(m[3]) : qpBytes(m[3].replace(/_/g, " ")));
    at = m.index + m[0].length;
  }
  flush();
  return out + value.slice(at);
}

/** In `BASE64_VALUE`: the "=" that ends a group. */
const BASE64_END = -2;

/** A character's six bits by its code; -1 for one that is no base64. */
const BASE64_VALUE = (() => {
  const table = new Int8Array(256).fill(-1);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < alphabet.length; i++) table[alphabet.charCodeAt(i)] = i;
  table["=".charCodeAt(0)] = BASE64_END;
  return table;
})();

/**
 * Base64 as mail carries it. There is no input this cannot read (finding
 * 2026-10-12). It used to be `atob`, which takes a "=" at the very end only
 * and threw on everything else: a generator that pads every line on its own,
 * two encodings joined into one, a padding that is one "=" short. One such
 * part was the whole message's error — it could not be opened at all.
 *
 * A "=" ends a group wherever it stands, and the reading goes on behind it:
 * two characters are one byte, three are two. The end of the data ends a group
 * likewise, as it did with `atob`. A single character of a group, in front of
 * a "=" or at the end, is six bits and no byte. Whatever is not base64 is
 * passed over, as RFC 2045 (6.8) asks and as it always was here. That is how
 * the desktop's parser reads a body too (mail-parser 1.0; `mail_imap.rs` holds
 * the table `imapClient.test.ts` holds). In an encoded word of a header it
 * still gives up at a character that is no base64; the desktop therefore
 * hands its head lines on as sent and they are read here (`readHead` in
 * `mailClient.ts`, Fehlerliste 0.9.0 C7).
 */
export function base64Bytes(s: string): Uint8Array {
  const out = new Uint8Array(Math.ceil((s.length * 3) / 4));
  let length = 0;
  /** The characters of the open group, six bits each, and how many they are. */
  let group = 0;
  let count = 0;
  const endGroup = (): void => {
    if (count === 2) out[length++] = group >> 4;
    else if (count === 3) {
      out[length++] = group >> 10;
      out[length++] = group >> 2;
    }
    group = 0;
    count = 0;
  };
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const value = code < 256 ? BASE64_VALUE[code] : -1;
    if (value >= 0) {
      group = (group << 6) | value;
      if (++count === 4) {
        out[length++] = group >> 16;
        out[length++] = group >> 8;
        out[length++] = group;
        group = 0;
        count = 0;
      }
    } else if (value === BASE64_END) {
      endGroup();
    }
  }
  endGroup();
  return length === out.length ? out : out.slice(0, length);
}

/**
 * Cut-off base64 up to the end of its last whole group of four characters (or
 * of one a "=" ended): the characters of a group the cut left open stand for
 * a byte that is not all there.
 */
function wholeBase64Groups(s: string): string {
  let count = 0;
  let end = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const value = code < 256 ? BASE64_VALUE[code] : -1;
    if (value >= 0 && ++count === 4) {
      count = 0;
      end = i + 1;
    } else if (value === BASE64_END) {
      count = 0;
      end = i + 1;
    }
  }
  return s.slice(0, end);
}

function qpBytes(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "=" && i + 2 < s.length) {
      const hex = s.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        out.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
      // Soft line break: "=" at end of line.
      if (/^\r?\n/.test(s.slice(i + 1))) {
        i += s[i + 1] === "\r" ? 2 : 1;
        continue;
      }
    }
    out.push(c.charCodeAt(0) & 0xff);
  }
  return new Uint8Array(out);
}

/** `name="x"; charset=utf-8` → map. Handles quoted values. */
export function parseParams(value: string): Map<string, string> {
  const out = new Map<string, string>();
  const chunks: string[] = [];
  let part = "", quoted = false;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (quoted && char === "\\" && index + 1 < value.length) { part += value[++index]; continue; }
    if (char === '"') { quoted = !quoted; part += char; continue; }
    if (!quoted && char === ";") { chunks.push(part); part = ""; } else part += char;
  }
  chunks.push(part);
  for (const chunk of chunks.slice(1)) {
    const i = chunk.indexOf("=");
    if (i < 0) continue;
    const k = chunk.slice(0, i).trim().toLowerCase();
    let v = chunk.slice(i + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    out.set(k, decodeWords(v));
  }
  const continued = new Map<string, Array<{ index: number; encoded: boolean; value: string }>>();
  for (const [key, val] of out) {
    const match = /^([^*]+)\*(?:(\d+)(\*)?)?$/.exec(key);
    if (!match) continue;
    const parts = continued.get(match[1]) ?? [];
    parts.push({ index: Number(match[2] ?? 0), encoded: match[2] === undefined || !!match[3], value: val });
    continued.set(match[1], parts);
  }
  for (const [key, parts] of continued) {
    parts.sort((a, b) => a.index - b.index);
    if (parts.some((part, index) => part.index !== index)) continue;
    const joined = parts.map(part => part.value).join("");
    if (!parts[0].encoded) { out.set(key, joined); continue; }
    const first = joined.indexOf("'"), second = joined.indexOf("'", first + 1);
    if (first < 0 || second < 0) continue;
    const bytes: number[] = [];
    const raw = joined.slice(second + 1);
    let valid = true;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === "%") {
        const hex = raw.slice(i + 1, i + 3);
        if (!/^[a-f0-9]{2}$/i.test(hex)) { valid = false; break; }
        bytes.push(parseInt(hex, 16)); i += 2;
      } else bytes.push(raw.charCodeAt(i));
    }
    if (valid) out.set(key, dec(joined.slice(0, first) || "utf-8").decode(new Uint8Array(bytes)));
  }
  return out;
}

/** A parsed header block, as `parseHeaders` returns it. */
type HeaderMap = ReadonlyMap<string, string>;

/** One multipart/alternative around a part, and the direct child of it that leads to the part. */
interface AlternativeBranch {
  alternative: number;
  child: number;
}

/** The type a part's own Content-Type names, lower case and without its parameters; "" where it names none. */
function namedType(headers: HeaderMap): string {
  return (headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * A part's media type: text/plain where it names none (RFC 2045, 5.1). An
 * empty value names none either — it used to be the type "", which no reader
 * shows; the desktop's parser reads it as text/plain.
 */
function contentType(headers: HeaderMap): string {
  return namedType(headers) || "text/plain";
}

function dispositionOf(headers: HeaderMap): string | null {
  return (headers.get("content-disposition") ?? "").split(";")[0].trim().toLowerCase() || null;
}

/** Where a list row looks for a message's opening words: a plain text or an HTML part not attached as a file. */
function showsAsText(mime: string, disposition: string | null): boolean {
  return (mime === "text/plain" || mime === "text/html") && disposition !== "attachment";
}

/**
 * Whether a part is words of the message's own text — a plain text or an
 * HTML part its body is made of — rather than a file (RFC 8621, 4.1.4, the
 * rule mail-parser follows on the desktop): it is not attached as a file, and
 * it is the first part where it stands, or it carries no file name and does
 * not stand in a multipart/related behind the first part. A named text further
 * down a message — the note Apple Mail attaches inline — is a file.
 */
function partOfTheText(mime: string, disposition: string | null, name: string | null, position: number, parent: string): boolean {
  if ((mime !== "text/plain" && mime !== "text/html") || disposition === "attachment") return false;
  return position === 0 || (parent !== "multipart/related" && name === null);
}

/**
 * THE rule of what is a file of a message, on both shells (Fehlerliste 0.9.0
 * C6; `attachment_parts` in `mail_imap.rs` follows it, and one set of example
 * messages holds both, `imapAttachments.test.ts` and `mail_imap.rs`):
 *
 * Every part of the message that is not divided into others is a file of it —
 * whatever its type, named or not, attached or inline, an image the HTML shows
 * by `cid:` included — except the words of its text: a plain text or an HTML
 * part that is part of the text (`partOfTheText`), and the one part of a
 * message of one part that is read as its words (`wordsOfAWholeMessage`). An
 * enclosed message is one file; the parts inside it are its own. So a picture
 * the reader does not show in place is never invisible: it is in the list,
 * can be opened and saved, and goes along with a forward.
 */
function isMessageFile(wholeWords: boolean, ofTheText: boolean): boolean {
  return !wholeWords && !ofTheText;
}

/** A type and a subtype as the rule spells them (RFC 2045, 5.1: two tokens). */
const MEDIA_TYPE = /^([!#$%&'*+.^_`|~0-9a-z-]+)\/([!#$%&'*+.^_`|~0-9a-z-]+)$/;

/**
 * Subtypes of text that are data for a program, not words for a person: an
 * invitation, a contact card. A message that is nothing but one of them has
 * no text to show (`mail_imap.rs` holds the same list).
 */
const DATA_TEXT = new Set(["calendar", "x-vcalendar", "vcard", "x-vcard", "directory"]);

/**
 * Whether a message that is ONE part, not divided into any, is words the
 * reader shows as its text although it is not text/plain (open-items plan
 * 3.78 no. 12). A text of another subtype — `text/markdown`, `text/x-patch`,
 * `text/enriched` — is read as plain text (RFC 2046, 4.1.4), and so is a
 * Content-Type the rule cannot read as a type: `text` without a subtype,
 * `text/plain charset=us-ascii` without its semicolon (RFC 2045, 5.2). Such a
 * message used to open empty, and was in no list of files either. Not one
 * attached as a file, and not one that is data (`DATA_TEXT`). Inside a
 * multipart such a part is a file (`isMessageFile`). The desktop reads the same
 * messages alike (`whole_message_text_part` in `mail_imap.rs`).
 */
function wordsOfAWholeMessage(headers: HeaderMap): boolean {
  if (dispositionOf(headers) === "attachment") return false;
  const type = MEDIA_TYPE.exec(namedType(headers));
  if (!type) return true;
  return type[1] === "text" && type[2] !== "html" && !DATA_TEXT.has(type[2]);
}

/**
 * The type of a part of a multipart/digest that names none of its own: an
 * enclosed message (RFC 2046, 5.1.5), not a text. It begins with the empty
 * line where it has no header line at all.
 */
function inDigest(parent: string, headers: HeaderMap): string | null {
  return parent === "multipart/digest" && namedType(headers) === "" ? "message/rfc822" : null;
}


/**
 * The delimiter line between the parts of a multipart, in `wireOf` form; null
 * for a part that is none, or that does not name its boundary. The boundary
 * comes from a header that was read as text; the body it divides is bytes.
 */
function delimiterOf(headers: HeaderMap): string | null {
  if (!contentType(headers).startsWith("multipart/")) return null;
  const boundary = parseParams(headers.get("content-type") ?? "").get("boundary");
  return boundary ? "--" + wireOf(boundary) : null;
}

/** A part's bytes, its transfer encoding undone. `body` is in `wireOf` form. */
function decodeBody(headers: HeaderMap, body: string): Uint8Array {
  const encoding = (headers.get("content-transfer-encoding") ?? "7bit").trim().toLowerCase();
  if (encoding === "base64") return base64Bytes(body);
  if (encoding === "quoted-printable") return qpBytes(body);
  return wireBytes(body);
}

/**
 * Bytes as text in the charset a part declares. Without one they are read as
 * UTF-8 — as they always were here, and as the desktop's parser reads them.
 * `cut` is for a prefix that may end inside a character.
 */
function decodeCharset(headers: HeaderMap, bytes: Uint8Array, cut = false): string {
  const charset = parseParams(headers.get("content-type") ?? "").get("charset") ?? "utf-8";
  return dec(charset).decode(cut && /^utf-?8$/i.test(charset) ? withoutCutSequence(bytes) : bytes);
}

function decodeText(headers: HeaderMap, body: string): string {
  return decodeCharset(headers, decodeBody(headers, body));
}

/**
 * A delimiter line without the blanks a transport may have put behind it. Only
 * a blank, a tab and the carriage return: in a string of one character per
 * byte, `trimEnd` would take the byte 0xA0 for padding, too.
 */
function withoutPadding(line: string): string {
  let end = line.length;
  while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t" || line[end - 1] === "\r")) end--;
  return line.slice(0, end);
}

/**
 * Splits a multipart body at its delimiter lines (`delimiterOf`). The parts
 * are cut out of the body as they stand: a part can be a file, and a file's
 * line breaks are its own. Only the line break in front of a delimiter belongs
 * to the delimiter. A body that ends before its closing delimiter — the first
 * bytes of one, for the list — ends its last part where it ends.
 */
function splitMultipart(body: string, marker: string): string[] {
  const parts: string[] = [];
  /** Where the open part's content begins; -1 in front of the first delimiter. */
  let partStart = -1;
  for (let lineStart = 0; lineStart <= body.length; ) {
    const newline = body.indexOf("\n", lineStart);
    const line = withoutPadding(body.slice(lineStart, newline < 0 ? body.length : newline));
    if (line === marker || line === marker + "--") {
      if (partStart >= 0) {
        let partEnd = lineStart;
        if (partEnd > partStart && body[partEnd - 1] === "\n") partEnd--;
        if (partEnd > partStart && body[partEnd - 1] === "\r") partEnd--;
        parts.push(body.slice(partStart, partEnd));
      }
      if (line !== marker) return parts;
      partStart = newline < 0 ? body.length : newline + 1;
    }
    if (newline < 0) break;
    lineStart = newline + 1;
  }
  if (partStart >= 0) parts.push(body.slice(partStart));
  return parts;
}

/**
 * Parses a raw RFC 822 message into the shape the shared mail client already
 * speaks (text, html, attachment list). Deliberately tolerant: a malformed
 * part must never lose the rest of the message.
 *
 * Takes the message as the bytes the server sent. A string is read as its
 * UTF-8 bytes, so a message built in a test parses like the one on the wire.
 *
 * `text` is the plain-text version of the message's BODY: the first text part
 * a reader would show, or — where that one is HTML — its other version: a
 * text/plain part in ANOTHER branch of a multipart/alternative the HTML lies
 * in. A plain-text part anywhere else is something else. Under an HTML mail it
 * is typically the footer a mailing list appended; next to the HTML inside one
 * branch it is a second piece of that version, not a version of its own. A
 * reply that quoted either instead of the mail would quote a different text on
 * the phone than on the desktop, whose parser reads the body this way.
 */
export function parseMessage(raw: Uint8Array | string): ParsedMessage {
  const wire = wireOf(raw);
  const { head, body, counted } = readHeaderBlock(wire);
  const headers = headersOf(head);
  const parts: ParsedPart[] = [];
  /**
   * Per part, in the order of `parts`: the branches it lies in — one entry for
   * each multipart/alternative around it, naming that alternative and which of
   * its direct children leads to the part.
   */
  const branchesOf: Array<ReadonlyArray<AlternativeBranch>> = [];
  let alternatives = 0;
  let index = 0;
  /** The message's one part, where it is words of another type than text/plain (`wordsOfAWholeMessage`). */
  let whole: ParsedPart | null = null;

  /** Per part, in the order of `parts`: whether it is words of the message's text (`partOfTheText`). */
  const ofTheText: boolean[] = [];
  const walk = (partHeaders: Map<string, string>, partBody: string, depth: number, branches: ReadonlyArray<AlternativeBranch>, parent = "", position = 0): void => {
    if (depth > 12) return; // pathological nesting guard
    const type = inDigest(parent, partHeaders) ?? contentType(partHeaders);
    if (type.startsWith("multipart/")) {
      const delimiter = delimiterOf(partHeaders);
      if (!delimiter) return;
      // What lies inside one branch (an HTML part with its images) belongs to that version.
      const alternative = type === "multipart/alternative" ? ++alternatives : 0;
      splitMultipart(partBody, delimiter).forEach((chunk, child) => {
        const sub = splitHeaders(chunk);
        walk(headersOf(sub.head), sub.body, depth + 1, alternative ? [...branches, { alternative, child }] : branches, type, child);
      });
      return;
    }
    const disposition = dispositionOf(partHeaders);
    // Whether the part is named, as the desktop's parser decides it: by the
    // first of its file name and its name that is not empty — a name of
    // blanks names it (mail-parser, `has_part_name`; an empty value is no
    // value there). The name it is shown and saved by is the first of the two
    // that is not blank; a part without one is "attachment" (Fehlerliste
    // 0.9.0 F24, review of 2026-11-17).
    const fileName = parseParams(partHeaders.get("content-disposition") ?? "").get("filename");
    const typeName = parseParams(partHeaders.get("content-type") ?? "").get("name");
    const asked = fileName || typeName;
    const shown = [fileName, typeName].map((value) => (value === undefined ? "" : trimBlank(value))).find((value) => value !== "") ?? null;
    const name = asked !== undefined && asked !== "" ? (shown ?? "") : null;
    const wholeWords = depth === 0 && wordsOfAWholeMessage(partHeaders);
    const isText = wholeWords || (type.startsWith("text/") && disposition !== "attachment");
    const text = partOfTheText(type, disposition, name, position, parent);
    const part: ParsedPart = {
      mime: type,
      name: shown,
      disposition,
      text: isText ? decodeText(partHeaders, partBody) : null,
      bytes: isMessageFile(wholeWords, text) ? decodeBody(partHeaders, partBody) : null,
      index: ++index,
    };
    if (wholeWords) whole = part;
    parts.push(part);
    branchesOf.push(branches);
    ofTheText.push(text);
  };

  walk(headers, body, 0, []);
  // Set inside `walk`, which the narrowing of `let` does not follow.
  const wholePart = whole as ParsedPart | null;

  const first = parts.findIndex((_, at) => ofTheText[at]);
  let text: string | null = null;
  if (first < 0 && wholePart) {
    text = wholePart.text;
  } else if (first >= 0 && parts[first].mime === "text/plain") {
    text = parts[first].text;
  } else if (first >= 0) {
    const own = branchesOf[first];
    const otherVersion = (at: number): boolean =>
      branchesOf[at].some((branch) => own.some((mine) => mine.alternative === branch.alternative && mine.child !== branch.child));
    text = parts.find((part, at) => part.mime === "text/plain" && ofTheText[at] && part.text !== null && otherVersion(at))?.text ?? null;
  }
  const html = parts.find((p, at) => p.mime === "text/html" && ofTheText[at] && p.text !== null)?.text ?? null;
  // A file without a name of its own is listed as the desktop lists it; a
  // forward names it after its type (`carriedFiles.ts`).
  const attachments: MailAttachmentInfo[] = parts
    .filter((p) => p.bytes !== null)
    .map((p) => ({ index: p.index, name: p.name ?? "attachment", mime: p.mime, size: p.bytes?.length ?? 0 }));

  return { headers, uncertain: uncertainFields(decodeHeaderBlock(wireBytes(wire.slice(0, counted)))), text, html, attachments, parts };
}

/** A part as it is read: its header, and its body in `wireOf` form. */
interface BodyPart {
  headers: HeaderMap;
  body: string;
}

/** The part that opens a message, where it is one the list cannot read words from. */
const NO_WORDS: BodyPart = { headers: new Map(), body: "" };

/**
 * A cut-off body can end inside the delimiter line behind its last part: "-",
 * "--", "--bn". A last line that is the beginning of that delimiter is taken
 * for it, not for text — in a body that is whole, too, where it cannot be told
 * apart and is no word either.
 */
function withoutCutDelimiter(chunk: string, delimiter: string): string {
  const lineStart = chunk.lastIndexOf("\n") + 1;
  const last = chunk.slice(lineStart);
  return last !== "" && (delimiter + "--").startsWith(last) ? chunk.slice(0, lineStart) : chunk;
}

/**
 * The part whose words open a message, in a body that may be cut off: the
 * first one a reader shows as text, found the way `parseMessage` walks —
 * through every multipart around it, each divided at the delimiter its own
 * header names. `delimiter` is the one of `part` itself, null for a part that
 * is not divided. Null when there is no such part: a message that is a file,
 * an invitation, a picture has no words to open with.
 *
 * The list used to look one level deep (finding 2026-10-12). The text of a
 * mail that also carries a file lies in a multipart of its own — the plain and
 * the HTML version, inside the one that holds the file as well — and the list
 * took that inner multipart for the text: it showed the header lines of its
 * first part, "Content-Type: text/plain; …", where the first words belong. A
 * text file in front of the text was taken for the text, too, and a message
 * that is no text at all showed what it is made of ("BEGIN:VCALENDAR …").
 */
function openingPart(part: BodyPart, delimiter: string | null, depth = 0): BodyPart | null {
  if (depth > 12) return null; // pathological nesting guard
  if (delimiter === null) {
    const shown = showsAsText(contentType(part.headers), dispositionOf(part.headers)) || (depth === 0 && wordsOfAWholeMessage(part.headers));
    return shown ? part : null;
  }
  // In a digest a part that names no type is an enclosed message: no words of this one.
  const digest = contentType(part.headers) === "multipart/digest";
  const chunks = splitMultipart(part.body, delimiter);
  for (let at = 0; at < chunks.length; at++) {
    const chunk = at === chunks.length - 1 ? withoutCutDelimiter(chunks[at], delimiter) : chunks[at];
    const sub = splitHeaders(chunk);
    if (/^\r?\n/.test(chunk)) {
      if (digest) continue;
      // A part that begins with the empty line has no header: an opened
      // message shows it as text, so its words open the message and no later
      // part's do. Header lines a generator wrote behind that empty line are
      // its text in an opened message; the row keeps them off, as it does those
      // at the top of a body, and reads by them what the words are — none, when
      // they name a file. Of a part the bytes end in whose header lines are
      // not finished, it shows nothing: the type may be the next line. That
      // costs a whole last part made of such lines its row, where the closing
      // delimiter is missing. Either way the search ends here, on every level.
      const block = headerBlockAt(sub.body);
      if (block && namesTypeOrEncoding(block.headers)) return openingPart(block, delimiterOf(block.headers), depth + 1) ?? NO_WORDS;
      if (block && !block.finished && at === chunks.length - 1 && part.body.endsWith(chunks[at])) return NO_WORDS;
      return openingPart({ headers: new Map(), body: sub.body }, null, depth + 1);
    }
    const headers = headersOf(sub.head);
    if (inDigest(digest ? "multipart/digest" : "", headers)) continue;
    const found = openingPart({ headers, body: sub.body }, delimiterOf(headers), depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * A block of header lines at the very top of a body: up to its first empty
 * line every line is a header line (a field name of printable characters and a
 * colon, or the continuation of one). Null for every other body — a line in the
 * middle of a text that begins like a header field is a line of that text.
 * `finished` says whether an empty line ends the block: one a cut ended has
 * none, and its last line may be half a field name.
 */
function headerBlockAt(body: string): (BodyPart & { finished: boolean }) | null {
  const block = body.replace(/^[\r\n]+/, "");
  const split = splitHeaders(block);
  const lines = split.head.split(/\r?\n/);
  const finished = /\r?\n\r?\n/.test(block);
  const fits = (line: string, at: number): boolean =>
    /^[!-9;-~]+[ \t]*:/.test(line) || (at > 0 && /^[ \t]/.test(line)) || (!finished && at === lines.length - 1 && /^[!-9;-~]*\r?$/.test(line));
  return lines.every(fits) ? { headers: headersOf(split.head), body: split.body, finished } : null;
}

function namesTypeOrEncoding(headers: HeaderMap): boolean {
  return headers.has("content-type") || headers.has("content-transfer-encoding");
}

/** A body that begins with a header block of its own (`headerBlockAt`) that names a type or a transfer encoding. */
function ownHeader(body: string): BodyPart | null {
  const block = headerBlockAt(body);
  return block && namesTypeOrEncoding(block.headers) ? block : null;
}

/**
 * A one-line preview from the FIRST BYTES of a message body (device report B3:
 * the mobile list shows three lines, the third being the opening words).
 *
 * The input is `BODY[TEXT]<0.n>` — a truncated prefix, on purpose: the preview
 * rides along in the envelope FETCH instead of costing a second roundtrip.
 * That means it can be anything: plain text, quoted-printable, the boundary and
 * part headers of a multipart message, or HTML. Everything here is therefore
 * best-effort and MUST degrade to "" rather than show MIME plumbing to a
 * reader. `BODY[TEXT]` is used rather than `BODY[1]` because TEXT is accepted
 * by every server, and a BAD reply here would take the whole message list down.
 *
 * The prefix is bytes like the message it is cut from (a string stands for its
 * UTF-8 bytes), and the cut may fall inside a character. What the bytes mean
 * — charset and transfer encoding — stands in a header: `message` is the
 * message's own (a body of one part has no other), and a part inside the
 * prefix that brings its header replaces it. Without either, the list showed
 * `Gr=C3=BC=C3=9Fe` for a quoted-printable mail and marks for a Latin-1 one.
 *
 * WHICH part's words open the message is read the way an opened message is
 * read (`openingPart`), from the same header: what the body is, whether it is
 * divided into parts and at which line stands in the message's Content-Type.
 * A body that header calls a text is not searched for parts, and neither is
 * the body of a message that has no Content-Type at all — it is a text by
 * rule: the "---" line of a bounce and the header lines it quotes are its
 * words. Two things are still read from the look of the body's own lines:
 *  - a block of header lines at its very top that names a type or a transfer
 *    encoding is taken for its header (`ownHeader`: a header an empty line has
 *    cut in two, or one a server sent along with the text), and so is such a
 *    block at the top of a part, behind the empty line the part begins with (a
 *    generator's mistake). An opened message shows such lines as text; the
 *    list keeps them off the row;
 *  - where no header field of the message came along at all (a caller that
 *    has none), a delimiter line with part headers behind it divides the body.
 */
export function previewFromBodyPrefix(raw: Uint8Array | string, max = 160, message: HeaderMap = new Map()): string {
  const prefix = wireOf(raw);
  if (!prefix.trim()) return "";

  let whole: BodyPart = { headers: message, body: prefix };
  let delimiter = delimiterOf(message);
  if (delimiter === null) {
    const own = ownHeader(prefix);
    if (own) {
      whole = own;
      delimiter = delimiterOf(own.headers);
    } else if (message.size === 0) {
      const line = /^--[^\r\n]+$/m.exec(prefix);
      if (line && /content-type\s*:/i.test(prefix)) delimiter = withoutPadding(line[0]);
    }
  }
  // Anything past the truncation point simply is not there — then the preview
  // stays empty, which is honest.
  const opening = openingPart(whole, delimiter);
  if (!opening) return "";
  const { headers, body } = opening;

  const encoding = (headers.get("content-transfer-encoding") ?? "").trim().toLowerCase();
  // A prefix cut inside an escape ends in "=" or "=X": no text, and the byte
  // in front of it may be half a character, which the decoding below drops.
  // One cut inside base64 ends inside a group of four characters; read up to
  // the last whole one, and the cut is a cut between bytes (open-items plan
  // 3.78 no. 4: the row of a mail written in base64 used to stay empty).
  const bytes =
    encoding === "quoted-printable"
      ? qpBytes(body.replace(/=[0-9A-Fa-f]?$/, ""))
      : encoding === "base64"
        ? base64Bytes(wholeBase64Groups(body))
        : wireBytes(body);
  let text = decodeCharset(headers, bytes, true);

  if ((headers.get("content-type") ?? "").includes("text/html") || /<\/?(p|div|br|span|table)\b/i.test(text)) {
    // The cut can fall inside a tag or a character reference. What stands at
    // the very end as the beginning of one — "<", "</p", "&nbs" — is taken for
    // what a cut left, and is no word in a text that is whole either.
    text = htmlToPlainText(text.replace(/<(?:[/!?]?[A-Za-z][^<>]*|[/!?]?)$/, "").replace(/&#?[A-Za-z0-9]*$/, ""));
  }

  const flat = text
    .replace(/^--[^\r\n]*$/gm, " ") // a line that begins like a delimiter: one nothing said is one, or a signature's
    .replace(/\s+/g, " ")
    .trim();
  // No letters or digits at all means we hit plumbing, not prose.
  if (!/[\p{L}\p{N}]/u.test(flat)) return "";
  return flat.length > max ? flat.slice(0, max).trimEnd() + "…" : flat;
}

/**
 * An address header as sent → its mailboxes, each name apart from its address. The field is read into mailboxes
 * BEFORE any encoded word is decoded (`parseAddressList`), and only the names are decoded after: so a quoted name,
 * an encoded word or a comment that holds a comma or an address never becomes a mailbox of its own. A mailbox
 * without an address is left out. The one reader of both shells' IMAP (the desktop hands its header lines on as
 * `headLines`). Pure.
 */
export function headerMailboxes(value: string | undefined): MailAddress[] {
  if (!value) return [];
  const out: MailAddress[] = [];
  for (const mailbox of parseAddressList(value)) {
    if (mailbox.address === "") continue;
    const name = mailbox.name === undefined ? "" : decodeWords(mailbox.name).trim();
    out.push(name && name !== mailbox.address ? { name, address: mailbox.address } : { address: mailbox.address });
  }
  return out;
}

/** Address list header → the display form the app shows ("A <a@x>, B <b@y>"). */
export function headerAddresses(value: string | undefined): string {
  if (!value) return "";
  return decodeWords(value).trim();
}

/** Date header → epoch ms (0 when unparsable — the caller falls back). */
export function headerDate(value: string | undefined): number {
  if (!value) return 0;
  const t = Date.parse(decodeWords(value));
  return Number.isFinite(t) ? t : 0;
}

/** A blank of a file name: what `trim` takes away and what Rust's `is_whitespace` does (U+0085 besides), as the desktop reads it. */
const BLANK = /[\s\u0085]/;

/** A file name without the blanks around it (`shown_file_name` in `mail_imap.rs`). */
function trimBlank(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && BLANK.test(value[start])) start++;
  while (end > start && BLANK.test(value[end - 1])) end--;
  return value.slice(start, end);
}
