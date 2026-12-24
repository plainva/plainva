/**
 * An address field ("To", "Cc", a sender) read into its mailboxes, in ONE place for every path that sends or
 * replies: the phone's SMTP envelope and headers (`net/smtp.ts`, `net/mimeBuild.ts`), Graph (`toRecipients`), and
 * the reply fields of both shells (`replyAddress`, `replyRecipient`, `replyAllRecipients`). The desktop's Rust side
 * reads a field by the same rules (`parse_address_list` in `src-tauri/src/mail_smtp.rs`); both are held to one table
 * of cases, `addressListCases.json`.
 *
 * The rules, from RFC 5322 as far as a field a person typed or a header a server sent needs them:
 * - a comma or a semicolon separates two mailboxes, but not inside a quoted string, a comment or `<…>`;
 *   so `"Doe, John" <john@example.org>` is ONE mailbox;
 * - a colon outside those and outside a domain literal (`user@[IPv6:2001:db8::1]`, opened only right after `@`) opens a group: the group's name
 *   is dropped, its members stay (`Team: a@x, b@y;`), and an empty group (`undisclosed-recipients:;`) gives no
 *   mailbox; but not after an `@`, a `<` or a `>` of the same entry, for a group's name is a phrase and holds
 *   none: such an entry is unreadable as a whole (`bob@x.org From: <evil@x.example>`, a line folded into the next,
 *   gives no mailbox), never its last `<…>`;
 * - a field that holds a line break (CR or LF) after unfolding gives no mailbox at all: no header holds one, so one
 *   there is a line run into the next (`list@x.example\rReply-To: <evil@x.example>`), and what follows it must
 *   never decide where a mail goes (review mail-antwort-nachzug-3, H1; rather no address than a wrong one);
 * - a `<` or a domain literal that never closes is plain text (`Ben <ben@x.org, c@y.org`): it never swallows the
 *   rest of the field (`plainOpeners`); a quote or a comment that never closes still does, for what it holds may be a
 *   name or a remark, and its text must never become a mailbox;
 * - a blank is what Unicode calls white space, and U+FEFF besides (`BLANKS`), in both languages alike;
 * - the address is what the LAST `<…>` outside quotes and comments holds, else the entry without its comments;
 *   so a name that holds an address (`"Mallory <m@evil>" <real@example.org>`) never decides where a mail goes;
 * - the name is what stands before that `<`, its quoted parts unquoted and its comments left out.
 * Pure; reads every field, refuses none: whether an address is one a server takes is `readableAddress`.
 */

export interface Mailbox {
  /** The display name, unquoted; undefined where the entry has none. */
  name?: string;
  /** The address as written, not checked. */
  address: string;
}

/**
 * A blank: Unicode's White_Space and U+FEFF, the same set as `is_blank` in `mail_smtp.rs`. JavaScript's `\s` holds
 * U+FEFF but not U+0085, Rust's `char::is_whitespace` the other way round; neither is used alone here, so a field
 * reads alike in both languages.
 */
const BLANKS = /[\s\u0085]+/g;
const BLANK = /[\s\u0085]/;

/** `text` without the blanks around it (a scan, not a regular expression: an edge pattern backtracks quadratically). */
function trimBlank(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && BLANK.test(text[start]!)) start++;
  while (end > start && BLANK.test(text[end - 1]!)) end--;
  return text.slice(start, end);
}

/** How far a reading of openers that never close goes; past it the rest reads as written (a bound, not a rule). */
const PLAIN_ROUNDS = 64;

/** What `plainOpeners` may take as plain text: in a field a `<` and a domain literal, in an entry a quote and a comment. */
type Openers = "field" | "entry";

/**
 * The positions of `chars` whose opener never closes and is taken as plain text, by the rules of `entries` (a domain
 * literal and a `<` only where `field`). Read again and again: each round takes the innermost opener of `kinds` still
 * open at the end, until none is. `mail_smtp.rs` reads alike (`plain_openers`). Pure.
 */
function plainOpeners(chars: readonly string[], kinds: Openers): Set<number> {
  const field = kinds === "field";
  const plain = new Set<number>();
  for (let round = 0; round < PLAIN_ROUNDS; round++) {
    const open: Array<{ at: number; mark: boolean }> = [];
    let quoted = false;
    let escaped = false;
    let comment = 0;
    let angle = false;
    let literal = false;
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i]!;
      if (escaped) { escaped = false; continue; }
      if ((quoted || comment > 0) && c === "\\") { escaped = true; continue; }
      if (quoted) { if (c === '"') { quoted = false; open.pop(); } continue; }
      if (comment > 0) { if (c === "(") { comment++; open.push({ at: i, mark: !field }); } else if (c === ")") { comment--; open.pop(); } continue; }
      if (literal) { if (c === "]") { literal = false; open.pop(); } continue; }
      if (plain.has(i)) continue;
      if (c === '"') { quoted = true; open.push({ at: i, mark: !field }); }
      else if (c === "(") { comment = 1; open.push({ at: i, mark: !field }); }
      else if (field && c === "[" && !angle && chars[i - 1] === "@") { literal = true; open.push({ at: i, mark: true }); }
      else if (field && c === "<" && !angle) { angle = true; open.push({ at: i, mark: true }); }
      else if (field && c === ">" && angle) { angle = false; open.pop(); }
    }
    let next = -1;
    for (const opener of open) if (opener.mark) next = opener.at;
    if (next < 0) break;
    plain.add(next);
  }
  return plain;
}

/** The entries of a field, as written (trimmed), a group's name taken off. */
function entries(field: string): Entry[] {
  if (LINE_BREAK.test(field)) return [];
  const chars = Array.from(field);
  const plain = plainOpeners(chars, "field");
  const out: Entry[] = [];
  let current = "";
  let quoted = false;
  let escaped = false;
  let comment = 0;
  let angle = false;
  let literal = false;
  let notPhrase = false;
  let broken = false;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (escaped) { current += c; escaped = false; continue; }
    if ((quoted || comment > 0) && c === "\\") { current += c; escaped = true; continue; }
    if (quoted) { current += c; if (c === '"') quoted = false; continue; }
    if (comment > 0) { current += c; if (c === "(") comment++; else if (c === ")") comment--; continue; }
    // Inside a domain literal a quote or a parenthesis is plain text (RFC 5322 dtext), as in `mail_smtp.rs`.
    if (literal) { current += c; if (c === "]") literal = false; continue; }
    if (plain.has(i)) { current += c; if (c === "<") notPhrase = true; continue; }
    if (c === '"') { quoted = true; current += c; continue; }
    if (c === "(") { comment = 1; current += c; continue; }
    // A domain literal stands only right after an `@` (RFC 5322 `domain-literal`): a `[` in a name (`Anna [Acme <…>`)
    // is plain text.
    if (c === "[" && !angle && current.endsWith("@")) literal = true;
    else if (c === "<" && !angle) angle = true;
    else if (c === ">" && angle) angle = false;
    else if (!angle && (c === "," || c === ";")) { out.push({ text: current, broken }); current = ""; notPhrase = false; broken = false; continue; }
    else if (!angle && c === ":") {
      if (!notPhrase) { current = ""; continue; }
      broken = true;
    }
    if (c === "@" || c === "<" || c === ">") notPhrase = true;
    current += c;
  }
  out.push({ text: current, broken });
  return out.map((entry) => ({ text: trimBlank(entry.text), broken: entry.broken })).filter((entry) => entry.text !== "");
}

/** An entry of a field, trimmed; `broken` where a colon stood after an `@`, a `<` or a `>` of it (no group, no mailbox). */
interface Entry {
  text: string;
  broken: boolean;
}

/** A line break: CR or LF. */
const LINE_BREAK = /[\r\n]/;

/** One entry: the last `<…>` outside quotes and comments, and the name before it. */
function mailboxOf(entry: Entry): Mailbox {
  return readEntry(entry, false).mailbox;
}

/**
 * `mailboxOf`, and whether the address stood in `<…>`. Where `shown` (a text a shell showed, stored before the
 * mailboxes were read), one form more reads: the desktop stored a mailbox as `{name} <{address}>`, its name as
 * mail-parser read it, so a name may end in a quote or a parenthesis that never closes (`" <bob@x.org>` was the name
 * `"` and `bob@x.org`; review mail-antwort-nachzug-2, F5). Only that form, `shownRescue`: the opener stands right
 * before ` <…>`, the end of the entry. Any other text with an opener that never closes gives no address, for there
 * the opener may hold the `<…>` (`"Bank Support <evil@x.example>` as the phone stored a header; review
 * mail-antwort-nachzug-3, F1): the message reads its fresh head the next time it opens online. A header as sent is
 * never read so: there an open quote may hold anything, and what it holds never becomes a mailbox.
 */
function readEntry({ text: entry, broken }: Entry, shown: boolean, alone = true): { mailbox: Mailbox; angled: boolean } {
  // Read as written, which is no address (it holds the colon): never the last `<…>` of a line run into the next.
  if (broken) return { mailbox: { address: phrase(entry, false) }, angled: false };
  const units = entry.split("");
  let found = lastAngle(units, new Set());
  if (shown && !found.angle && found.open) {
    const opener = shownRescue(units, alone);
    if (opener !== undefined) found = lastAngle(units, new Set([opener]));
  }
  const angle = found.angle;
  if (!angle) return { mailbox: { address: phrase(entry, false) }, angled: false };
  const name = phrase(entry.slice(0, angle.open), true);
  return { mailbox: { ...(name ? { name } : {}), address: trimBlank(entry.slice(angle.open + 1, angle.close)) }, angled: true };
}

/**
 * Where `units` is `{name} <{address}>` as the desktop stored it and the name ends in a quote or a parenthesis that
 * never closes: that opener's position, read then as plain text; else undefined. The `<…>` ends the entry, holds no
 * `<` or `>`, follows the opener after one space, the name before the opener holds no `<` or `>` and, unless the
 * entry is `alone` (the text's only entry: a group name before it, as in `Team: " <e@v.org>`, is part of the entry,
 * as it was on main; review mail-antwort-nachzug-4-1, F12b), is not blank, and with the opener as plain text nothing
 * stays open. Pure.
 */
function shownRescue(units: readonly string[], alone: boolean): number | undefined {
  const close = units.length - 1;
  const open = units.lastIndexOf("<");
  if (units[close] !== ">" || open < 2 || units.indexOf(">", open) !== close || units[open - 1] !== " ") return undefined;
  const opener = open - 2;
  if (units[opener] !== '"' && units[opener] !== "(") return undefined;
  // The name before the opener holds no `<` or `>` (a quoted `"Bob <bob@x.org>"` before ` " <evil@…>` is what a
  // sender wrote into the head), and a name of the opener alone is rescued only where the entry is the only one:
  // `Bob <bob@x.org>, " <evil@…>` as the phone stored a head gives Bob alone, as a fresh head does
  // (review mail-antwort-nachzug-3-2, F12). A desktop list with such a name loses that recipient visibly, and so does
  // a desktop name with `<` or `>` before the opener (`a<b" <bob@x.org>`; review mail-antwort-nachzug-4-1, F12c).
  const before = units.slice(0, opener);
  if (before.some((c) => c === "<" || c === ">") || (!alone && !before.some((c) => c.trim() !== ""))) return undefined;
  const found = lastAngle(units, new Set([opener]));
  return found.angle?.open === open && !found.open ? opener : undefined;
}

/** The last `<…>` of `units` outside quotes and comments (those at `plain` read as plain text), and whether a quote or a comment is still open at the end. */
function lastAngle(units: readonly string[], plain: ReadonlySet<number>): { angle?: { open: number; close: number }; open: boolean } {
  let quoted = false;
  let escaped = false;
  let comment = 0;
  let open = -1;
  let angle: { open: number; close: number } | undefined;
  for (let i = 0; i < units.length; i++) {
    const c = units[i]!;
    if (escaped) { escaped = false; continue; }
    if ((quoted || comment > 0) && c === "\\") { escaped = true; continue; }
    if (quoted) { if (c === '"') quoted = false; continue; }
    if (comment > 0) { if (c === "(") comment++; else if (c === ")") comment--; continue; }
    if (plain.has(i)) continue;
    if (c === '"') quoted = true;
    else if (c === "(") comment = 1;
    else if (c === "<") open = i;
    else if (c === ">" && open >= 0) { angle = { open, close: i }; open = -1; }
  }
  return { ...(angle ? { angle } : {}), open: quoted || comment > 0 };
}

/** The text of a phrase: comments left out; quoted parts unquoted where `unquote`. */
function phrase(text: string, unquote: boolean): string {
  const chars = text.split("");
  // A name's quote or comment that never closes is plain text in it; an address's is left out, as before.
  const plain = unquote ? plainOpeners(chars, "entry") : new Set<number>();
  let out = "";
  let quoted = false;
  let escaped = false;
  let comment = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (escaped) { if (comment === 0) out += c; escaped = false; continue; }
    if ((quoted || comment > 0) && c === "\\") { escaped = true; if (!unquote && comment === 0) out += c; continue; }
    if (quoted) { if (c === '"') { quoted = false; if (!unquote) out += c; } else out += c; continue; }
    if (comment > 0) { if (c === "(") comment++; else if (c === ")") comment--; continue; }
    if (plain.has(i)) { out += c; continue; }
    if (c === '"') { quoted = true; if (!unquote) out += c; continue; }
    if (c === "(") { comment = 1; continue; }
    out += c;
  }
  return trimBlank(out.replace(BLANKS, " "));
}

/** Every mailbox of a field, in order. */
export function parseAddressList(field: string | null | undefined): Mailbox[] {
  return entries(field ?? "").map(mailboxOf).filter((mailbox) => mailbox.address !== "" || mailbox.name !== undefined);
}

/**
 * A field as a shell SHOWS it, read the safe way: the `from`/`to` text of a message stored before it carried its
 * mailboxes (`MailMessage.fromList`). Such a text carries a name unquoted (`evil@attacker.example, Bob <bob@x.org>`),
 * so a comma or a semicolon in a name cannot be told from the next mailbox; a name must still never decide where a
 * mail goes. So: where any entry holds its address in `<…>`, only those count, each with its last `<…>`, and a bare
 * entry beside them, which may be a piece of a name, counts for nothing; without any `<…>`, every entry counts as
 * written. That gives never more addresses than the mailboxes of the text hold; a bare mailbox beside a named one
 * may be missed, and is then missing visibly from the field. For a recipient list (`To`); a sender reads narrower
 * (`shownSenderMailbox`). Pure.
 */
export function shownTextMailboxes(text: string | null | undefined): Mailbox[] {
  const parts = entries(text ?? "");
  const read = parts.map((entry) => readEntry(entry, true, parts.length === 1));
  const angled = read.filter((entry) => entry.angled);
  if (angled.length === 0) return read.map((entry) => entry.mailbox).filter((mailbox) => mailbox.address !== "");
  return angled.map((entry) => entry.mailbox).filter((mailbox) => mailbox.address !== "");
}

/**
 * A SENDER as a shell shows it, read the safe way (a `from` text stored before `MailMessage.fromList`): at most ONE
 * mailbox. Where the text has `<…>` anywhere, the last `<…>` of the whole text, its name everything before it — so
 * `Mallory <m@evil.example>, Bob <bob@x.org>`, a name with a comma and an address in it, gives `bob@x.org` alone.
 * Without any `<…>`, the text's one entry, or nothing where it has several (a name alone reads so too). A sender of
 * several mailboxes is allowed but rare; it then visibly loses all but one. Pure.
 */
export function shownSenderMailbox(text: string | null | undefined): Mailbox[] {
  const parts = entries(text ?? "");
  const read = parts.map((entry) => readEntry(entry, true, parts.length === 1));
  if (read.some((entry) => entry.angled)) {
    const whole = readEntry({ text: trimBlank(text ?? ""), broken: parts.some((entry) => entry.broken) }, true).mailbox;
    return whole.address === "" ? [] : [whole];
  }
  return read.length === 1 && read[0]!.mailbox.address !== "" ? [read[0]!.mailbox] : [];
}

/** An encoded word (RFC 2047), as it was written. */
const ENCODED_WORD = /=\?[^?]+\?[bq]\?[^?]*\?=/i;

/**
 * Whether a server takes `address` as one: an `@` with text on both sides, and no blank, no control or format
 * character (U+202E, U+200B, …), none of `<>(),;:"[]\`, and no encoded word (RFC 2047 allows none in an address:
 * `bob@=?utf-8?B?eC5vcmc=?=` read literally is no address, and the phone shows it decoded; review
 * mail-antwort-nachzug-2, F4).
 */
export function readableAddress(address: string): boolean {
  const at = address.lastIndexOf("@");
  return at > 0 && at < address.length - 1 && !/[\s\p{Cc}\p{Cf}<>(),;:"[\]\\]/u.test(address) && !ENCODED_WORD.test(address);
}

/** A name a person reads: no control or format character in it (a reply field gives the address alone then). */
export function plainName(name: string | undefined): name is string {
  return !!name && !/[\p{Cc}\p{Cf}]/u.test(name);
}

/** A mailbox as a field holds it: `Name <addr>`, the name quoted where our reading of a field would split it. */
export function formatMailbox(mailbox: Mailbox): string {
  if (!mailbox.name) return mailbox.address;
  const name = /[",;:<>()@[\]\\]/.test(mailbox.name) ? `"${mailbox.name.replace(/[\\"]/g, (c) => "\\" + c)}"` : mailbox.name;
  return `${name} <${mailbox.address}>`;
}
