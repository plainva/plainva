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
 *   mailbox;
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

/** The entries of a field, as written (trimmed), a group's name taken off. */
function entries(field: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  let escaped = false;
  let comment = 0;
  let angle = false;
  let literal = false;
  for (const c of field) {
    if (escaped) { current += c; escaped = false; continue; }
    if ((quoted || comment > 0) && c === "\\") { current += c; escaped = true; continue; }
    if (quoted) { current += c; if (c === '"') quoted = false; continue; }
    if (comment > 0) { current += c; if (c === "(") comment++; else if (c === ")") comment--; continue; }
    // Inside a domain literal a quote or a parenthesis is plain text (RFC 5322 dtext), as in `mail_smtp.rs`.
    if (literal) { current += c; if (c === "]") literal = false; continue; }
    if (c === '"') { quoted = true; current += c; continue; }
    if (c === "(") { comment = 1; current += c; continue; }
    // A domain literal stands only right after an `@` (RFC 5322 `domain-literal`): a `[` in a name (`Anna [Acme <…>`)
    // is plain text, and an unclosed one never swallows the rest of the field.
    if (c === "[" && !angle && current.endsWith("@")) literal = true;
    else if (c === "<") angle = true;
    else if (c === ">") angle = false;
    else if (!angle && (c === "," || c === ";")) { out.push(current); current = ""; continue; }
    else if (!angle && c === ":") { current = ""; continue; }
    current += c;
  }
  out.push(current);
  return out.map(trimBlank).filter(Boolean);
}

/** One entry: the last `<…>` outside quotes and comments, and the name before it. */
function mailboxOf(entry: string): Mailbox {
  return readEntry(entry).mailbox;
}

/** `mailboxOf`, and whether the address stood in `<…>`. */
function readEntry(entry: string): { mailbox: Mailbox; angled: boolean } {
  let quoted = false;
  let escaped = false;
  let comment = 0;
  let open = -1;
  let found: { open: number; close: number } | undefined;
  for (let i = 0; i < entry.length; i++) {
    const c = entry[i]!;
    if (escaped) { escaped = false; continue; }
    if ((quoted || comment > 0) && c === "\\") { escaped = true; continue; }
    if (quoted) { if (c === '"') quoted = false; continue; }
    if (comment > 0) { if (c === "(") comment++; else if (c === ")") comment--; continue; }
    if (c === '"') quoted = true;
    else if (c === "(") comment = 1;
    else if (c === "<") open = i;
    else if (c === ">" && open >= 0) { found = { open, close: i }; open = -1; }
  }
  if (!found) return { mailbox: { address: phrase(entry, false) }, angled: false };
  const name = phrase(entry.slice(0, found.open), true);
  return { mailbox: { ...(name ? { name } : {}), address: trimBlank(entry.slice(found.open + 1, found.close)) }, angled: true };
}

/** The text of a phrase: comments left out; quoted parts unquoted where `unquote`. */
function phrase(text: string, unquote: boolean): string {
  let out = "";
  let quoted = false;
  let escaped = false;
  let comment = 0;
  for (const c of text) {
    if (escaped) { if (comment === 0) out += c; escaped = false; continue; }
    if ((quoted || comment > 0) && c === "\\") { escaped = true; if (!unquote && comment === 0) out += c; continue; }
    if (quoted) { if (c === '"') { quoted = false; if (!unquote) out += c; } else out += c; continue; }
    if (comment > 0) { if (c === "(") comment++; else if (c === ")") comment--; continue; }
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
  const read = entries(text ?? "").map(readEntry);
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
  const read = entries(text ?? "").map(readEntry);
  if (read.some((entry) => entry.angled)) {
    const whole = mailboxOf(trimBlank(text ?? ""));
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
