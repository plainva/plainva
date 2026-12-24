/**
 * How a header block is read, the same rule in both shells: which line is a header field, where the header ends,
 * and which fields are not certain (mail-kopf-feldname). `header_lines.rs` in the desktop's Rust part holds the same
 * rule; both read the tables `headerLinesCases.json` and `headerLinesFuzz.json`.
 *
 * Lines end at a line feed; the carriage returns before it belong to the line end (`\r\r\n`, a mail converted to
 * CRLF twice). A carriage return anywhere else stays in the line.
 *
 * - A field line begins at the very start of the line with its name: one or more printable ASCII characters other
 *   than the colon (RFC 5322 2.2), then blanks (SP, TAB; the obsolete form) or none, then the colon. A line that
 *   begins with SP or TAB folds into the field above. Every other line is no field line and is skipped, together with
 *   the folds under it: a byte-order mark, a no-break space, a vertical tab, a form feed or a carriage return in front
 *   of a name makes the line no field. Of a field written more than once, the first line counts.
 * - The header ends where the desktop's mail-parser (1.0.5) ends it: at a line made of nothing but SP, TAB, CR and FF
 *   (the empty line among them) that is no fold of a field. A line that begins with SP or TAB under a line
 *   mail-parser takes for a field (a colon in it, after any colons it begins with) folds into that field, a line of
 *   blanks among them (review mail-antwort-nachzug-2, F3); under any other line, or at the very top, a line of blanks
 *   ends the header, and so does `\r\r\n` or `\f\r\n` anywhere.
 * - A field is uncertain where the readers a message meets do not agree that it is there once. Other readers of the
 *   same bytes (a receiving server, which checks the sender against DMARC, another mail program, the earlier readers
 *   of both shells) are more lenient: they take a name after trimming a byte-order mark, a no-break space, control
 *   blanks or a carriage return around it, mail-parser takes `\rFrom:` for `From:`, some read a lone carriage return
 *   as a line end (mail-parser reads the address after it as the field's), and some read a field out of a folded
 *   line. So every line of the header in which any of these
 *   readings finds the name counts (`lenientNames`), a fold too where it is no fold of a field the rule reads. A line
 *   that begins with SP or TAB under such a field continues it, for every reader (RFC 5322 2.2.3, and so DKIM and
 *   DMARC read it): a name at its start is part of the value, as in the folded `h=` list of a signature; only what
 *   follows a lone carriage return in it counts. Where the header ends at a line that is not a
 *   clean empty line (`\n` or `\r\n`), a reader may read on: the lines up to the first clean empty line count as well.
 *   A field that the strict rule reads more than once, or a different number of times than the lenient count, or
 *   whose line holds a carriage return that ends no line, is uncertain: an address field of it gives no mailbox (`fieldMailboxes`), and an uncertain `From` shows no sender
 *   (`shownSender`). No shell shows a sender or takes a reply address that not every reading gives alike.
 *
 * Named limits: the list of a mailbox reads the header fields the server picked out (`HEADER.FIELDS`); a line the
 * server does not take for the field never reaches either shell there, so the list counts only what the server
 * sent. An opened message reads its whole header. A field name in another case (`fRoM`) counts as the same field, as
 * in every reader. A mail converted to CRLF twice (`\r\r\n`) whose text forwards a `From:` line shows no sender: a
 * reader may read on past its unclean end (review 1 of mail-kopf-feldname, F1). A mail that begins with a byte-order
 * mark shows no sender in either shell: the mark makes its first line no field (F2). A block that begins with two
 * byte-order marks ends one UTF-16 unit earlier here than in Rust, where the decoder keeps the second: the fields and
 * their certainty are the same (F7). Linear in what it reads: the body behind the header is not walked.
 */

/** What a lenient reader trims around a field name: JavaScript's `trim` set, the byte-order mark among it. */
const LENIENT_BLANKS = new Set([
  "\t", "\n", "\v", "\f", "\r", " ", " ", " ", " ", " ", " ", " ", " ", " ",
  " ", " ", " ", " ", " ", " ", " ", " ", " ", "　", "﻿",
]);

/** A field name by the strict rule: printable ASCII but the colon, then blanks or none, then the colon. */
const FIELD_NAME = /^([!-9;-~]+)[ \t]*:/;

/** One line: what it holds without its line end, and the line as written. */
interface Line {
  content: string;
  /** The line as written, its line end included. */
  raw: string;
  /** Where the line starts in the text. */
  start: number;
}

/** The line that starts at `start`, without the carriage returns before its line feed; null at the end of the text. */
function lineAt(text: string, start: number): Line | null {
  if (start >= text.length) return null;
  const lf = text.indexOf("\n", start);
  const end = lf < 0 ? text.length : lf + 1;
  let stop = lf < 0 ? text.length : lf;
  if (lf >= 0) while (stop > start && text.charCodeAt(stop - 1) === 13) stop--;
  return { content: text.slice(start, stop), raw: text.slice(start, end), start };
}

/** Whether a line begins with SP or TAB: a fold of the line above. */
function folds(line: Line): boolean {
  return line.content.startsWith(" ") || line.content.startsWith("\t");
}

/** Whether a line could end the header: a line feed ends it, and before that nothing but SP, TAB, CR and FF. */
function blankLine(line: Line): boolean {
  return line.raw.endsWith("\n") && /^[ \t\r\f]*$/.test(line.content);
}

/** Whether a line ending the header is a clean empty line, after which no reader reads on. */
function cleanEnd(line: Line): boolean {
  return line.raw === "\n" || line.raw === "\r\n";
}

/** Whether mail-parser takes a line for a field: after SP, TAB, CR, FF and colons in front, a colon in it. */
function parserField(content: string): boolean {
  // Walked as `parser_field` in `header_lines.rs` does: the blanks in front are skipped first, never read as part of a
  // name, so "  :" is no field. Linear, without a pattern that could backtrack over the blanks.
  let at = 0;
  while (at < content.length && " \t\r\f".includes(content[at])) at++;
  while (at < content.length && content[at] === ":") at++;
  const colon = content.indexOf(":", at);
  return colon > at;
}

/** The name of a line by the strict rule, lower case; null for a line that is no field line. */
function strictName(content: string): string | null {
  const m = FIELD_NAME.exec(content);
  return m ? m[1].toLowerCase() : null;
}

/** The names any lenient reading finds in a line, lower case: per stretch between lone carriage returns, the text before its first colon, trimmed. */
function lenientNames(content: string): string[] {
  const out: string[] = [];
  for (const stretch of content.split("\r")) {
    const colon = stretch.indexOf(":");
    if (colon < 0) continue;
    let start = 0;
    let end = colon;
    while (start < end && LENIENT_BLANKS.has(stretch[start])) start++;
    while (end > start && LENIENT_BLANKS.has(stretch[end - 1])) end--;
    if (end > start) out.push(stretch.slice(start, end).toLowerCase());
  }
  return out;
}

/** What follows the first carriage return in a line that ends no line, "" where there is none. */
function behindALoneCr(content: string): string {
  const cr = content.indexOf("\r");
  return cr < 0 ? "" : content.slice(cr + 1);
}

/** A header block as both shells read it. */
export interface HeaderReading {
  /** Each field by the strict rule (lower-case name), its value unfolded and trimmed; of a repeated field the first. */
  fields: Map<string, string>;
  /** The fields that are not certain (see the head of this file), lower case. */
  uncertain: Set<string>;
  /** The header as written, up to the line that ends it (not included). */
  head: string;
  /** What follows the line that ends the header; "" where nothing ends it. */
  body: string;
  /** How far the lenient count read: the header, its end and, after an end that is not clean, the lines up to the first clean empty line. */
  counted: number;
}

/** Reads a text that begins with a header block (a whole message, a part, or a header alone). Pure, linear in what it reads. */
export function readHeaderBlock(text: string): HeaderReading {
  const fields = new Map<string, string>();
  const strict = new Map<string, number>();
  const lenient = new Map<string, number>();
  /** Fields one of whose lines holds a carriage return that ends no line: a reader that takes it for a line end reads another value (mail-parser reads `From: a@x.org\r\rReply-To: b@y.org` as the sender `b@y.org`). */
  const split = new Set<string>();
  let current: { name: string; value: string } | null = null;
  /** Whether the lines above make a field for mail-parser, so a line that begins with a blank folds into it. */
  let inParserField = false;
  const close = () => {
    if (current && !fields.has(current.name)) fields.set(current.name, current.value.trim());
    current = null;
  };
  const countLenient = (content: string) => {
    for (const name of lenientNames(content)) lenient.set(name, (lenient.get(name) ?? 0) + 1);
  };
  let line = lineAt(text, 0);
  for (; line; line = lineAt(text, line.start + line.raw.length)) {
    if (folds(line) && inParserField) {
      // Under a field the rule reads, a line that begins with SP or TAB continues it (RFC 5322 2.2.3), for the sending
      // and the receiving server and for DKIM and DMARC alike: a name at its start is part of the value (the folded
      // `h=` list of a DKIM or ARC signature, `\t to:to:cc:`), never a field of its own. Only what follows a carriage
      // return that ends no line counts, for a reader that takes that carriage return for a line end.
      if (current) countLenient(behindALoneCr(line.content));
      else countLenient(line.content);
      if (current) {
        current.value += " " + line.content.replace(/^[ \t]+/, "");
        if (line.content.includes("\r")) split.add(current.name);
      }
      continue;
    }
    if (blankLine(line)) break;
    countLenient(line.content);
    inParserField = parserField(line.content);
    if (folds(line)) {
      // A fold under no field: no field by the rule, whatever mail-parser makes of it.
      close();
      continue;
    }
    close();
    const name = strictName(line.content);
    if (name === null) continue;
    strict.set(name, (strict.get(name) ?? 0) + 1);
    if (line.content.includes("\r")) split.add(name);
    current = { name, value: line.content.slice(line.content.indexOf(":") + 1) };
  }
  close();
  const headEnd = line ? line.start : text.length;
  const body = line ? text.slice(line.start + line.raw.length) : "";
  let counted = line ? line.start + line.raw.length : headEnd;
  if (line && !cleanEnd(line)) {
    for (let next = lineAt(text, counted); next && !cleanEnd(next); next = lineAt(text, counted)) {
      countLenient(next.content);
      counted = next.start + next.raw.length;
    }
  }
  const uncertain = new Set<string>(split);
  for (const [name, count] of strict) if (count > 1 || lenient.get(name) !== count) uncertain.add(name);
  for (const [name, count] of lenient) if (count !== (strict.get(name) ?? 0)) uncertain.add(name);
  return { fields, uncertain, head: text.slice(0, headEnd), body, counted };
}
