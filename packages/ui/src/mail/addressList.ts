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
 * - a colon outside those opens a group: the group's name is dropped, its members stay (`Team: a@x, b@y;`), and an
 *   empty group (`undisclosed-recipients:;`) gives no mailbox;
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

/** The entries of a field, as written (trimmed), a group's name taken off. */
function entries(field: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  let escaped = false;
  let comment = 0;
  let angle = false;
  for (const c of field) {
    if (escaped) { current += c; escaped = false; continue; }
    if ((quoted || comment > 0) && c === "\\") { current += c; escaped = true; continue; }
    if (quoted) { current += c; if (c === '"') quoted = false; continue; }
    if (comment > 0) { current += c; if (c === "(") comment++; else if (c === ")") comment--; continue; }
    if (c === '"') { quoted = true; current += c; continue; }
    if (c === "(") { comment = 1; current += c; continue; }
    if (c === "<") angle = true;
    else if (c === ">") angle = false;
    else if (!angle && (c === "," || c === ";")) { out.push(current); current = ""; continue; }
    else if (!angle && c === ":") { current = ""; continue; }
    current += c;
  }
  out.push(current);
  return out.map((entry) => entry.trim()).filter(Boolean);
}

/** One entry: the last `<…>` outside quotes and comments, and the name before it. */
function mailboxOf(entry: string): Mailbox {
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
  if (!found) return { address: phrase(entry, false) };
  const name = phrase(entry.slice(0, found.open), true);
  return { ...(name ? { name } : {}), address: entry.slice(found.open + 1, found.close).trim() };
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
  return out.replace(/\s+/g, " ").trim();
}

/** Every mailbox of a field, in order. */
export function parseAddressList(field: string | null | undefined): Mailbox[] {
  return entries(field ?? "").map(mailboxOf).filter((mailbox) => mailbox.address !== "" || mailbox.name !== undefined);
}

/**
 * Whether a server takes `address` as one: an `@` with text on both sides, and no blank, no control or format
 * character (U+202E, U+200B, …) and none of `<>(),;:"[]\`.
 */
export function readableAddress(address: string): boolean {
  const at = address.lastIndexOf("@");
  return at > 0 && at < address.length - 1 && !/[\s\p{Cc}\p{Cf}<>(),;:"[\]\\]/u.test(address);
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
