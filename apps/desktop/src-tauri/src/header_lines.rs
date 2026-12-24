//! How a header block is read, the same rule in both shells: which line is a header field, where the header ends,
//! and which fields are not certain (mail-kopf-feldname). The web view holds the same rule in
//! `packages/ui/src/mail/net/headerLines.ts`, whose head explains it; both read the tables `headerLinesCases.json`
//! and `headerLinesFuzz.json`, and this side is also held against mail-parser 1.0.5, which reads the message here.
//!
//! In short: a field line begins with a name of printable ASCII other than the colon, then blanks or none, then
//! the colon; a line that begins with SP or TAB folds into the field above; every other line is no field. The
//! header ends where mail-parser ends it. A field is uncertain where a line of it holds a carriage return that ends
//! no line, or where the strict rule reads it more than once, or a different number of times than a lenient count
//! that takes every reading other readers of the same bytes may make (a name trimmed of a byte-order mark, a
//! no-break space, control blanks or a carriage return; a lone carriage return as a line end; a field out of a
//! folded line; the lines past an end that is not a clean empty line).
//!
//! Named limit: the list reads the lines the server picked out (`HEADER.FIELDS`), and counts only those.

use std::collections::{BTreeMap, BTreeSet};

/// What a lenient reader trims around a field name: JavaScript's `trim` set, the byte-order mark among it.
const LENIENT_BLANKS: &[char] = &[
    '\t', '\n', '\u{b}', '\u{c}', '\r', ' ', '\u{a0}', '\u{1680}', '\u{2000}', '\u{2001}', '\u{2002}', '\u{2003}', '\u{2004}',
    '\u{2005}', '\u{2006}', '\u{2007}', '\u{2008}', '\u{2009}', '\u{200a}', '\u{2028}', '\u{2029}', '\u{202f}', '\u{205f}',
    '\u{3000}', '\u{feff}',
];

/// One line: what it holds without the carriage returns before its line feed, and where it starts and ends.
#[derive(Clone, Copy)]
struct Line<'a> {
    content: &'a [u8],
    raw: &'a [u8],
    start: usize,
}

impl Line<'_> {
    fn end(&self) -> usize {
        self.start + self.raw.len()
    }

    /// Whether the line begins with SP or TAB: a fold of the line above.
    fn folds(&self) -> bool {
        matches!(self.content.first(), Some(b' ' | b'\t'))
    }

    /// Whether the line could end the header: a line feed ends it, and before that nothing but SP, TAB, CR and FF.
    fn blank(&self) -> bool {
        self.raw.ends_with(b"\n") && self.content.iter().all(|b| matches!(b, b' ' | b'\t' | b'\r' | b'\x0c'))
    }

    /// Whether the line, ending the header, is a clean empty line, after which no reader reads on.
    fn clean_end(&self) -> bool {
        self.raw == b"\n" || self.raw == b"\r\n"
    }
}

fn line_at(text: &[u8], start: usize) -> Option<Line<'_>> {
    if start >= text.len() {
        return None;
    }
    let rest = &text[start..];
    let (raw, mut stop) = match rest.iter().position(|b| *b == b'\n') {
        Some(lf) => (&rest[..=lf], lf),
        None => (rest, rest.len()),
    };
    if raw.ends_with(b"\n") {
        while stop > 0 && rest[stop - 1] == b'\r' {
            stop -= 1;
        }
    }
    Some(Line { content: &rest[..stop], raw, start })
}

/// Whether mail-parser takes a line for a field: after SP, TAB, CR, FF and colons in front, a colon in it.
fn parser_field(content: &[u8]) -> bool {
    let rest: &[u8] = {
        let lead = content.iter().take_while(|b| matches!(b, b' ' | b'\t' | b'\r' | b'\x0c')).count();
        &content[lead..]
    };
    let colons = rest.iter().take_while(|b| **b == b':').count();
    let rest = &rest[colons..];
    matches!(rest.iter().position(|b| *b == b':'), Some(at) if at > 0)
}

/// The name of a line by the strict rule, lower case: printable ASCII but the colon, then blanks or none, then the colon.
fn strict_name(content: &[u8]) -> Option<String> {
    let name_len = content.iter().take_while(|b| (0x21..=0x7e).contains(*b) && **b != b':').count();
    if name_len == 0 {
        return None;
    }
    let after = content[name_len..].iter().position(|b| *b != b' ' && *b != b'\t').map(|at| name_len + at)?;
    (content[after] == b':').then(|| String::from_utf8_lossy(&content[..name_len]).to_ascii_lowercase())
}

/// The names any lenient reading finds in a line, lower case: per stretch between lone carriage returns, the text
/// before its first colon, trimmed.
fn lenient_names(content: &[u8]) -> Vec<String> {
    content
        .split(|b| *b == b'\r')
        .filter_map(|stretch| {
            let colon = stretch.iter().position(|b| *b == b':')?;
            let name = String::from_utf8_lossy(&stretch[..colon]);
            let name = name.trim_matches(LENIENT_BLANKS);
            (!name.is_empty()).then(|| name.to_lowercase())
        })
        .collect()
}

/// What follows the first carriage return in a line that ends no line, empty where there is none.
fn behind_a_lone_cr(content: &[u8]) -> &[u8] {
    content.iter().position(|b| *b == b'\r').map_or(&[], |cr| &content[cr + 1..])
}

/// A header block as both shells read it.
pub(crate) struct HeaderReading {
    /// Each field by the strict rule (lower-case name) with its value as written, unfolded: the bytes after the
    /// colon, each fold joined with one blank, not trimmed. Of a repeated field the first.
    #[cfg_attr(not(test), expect(dead_code, reason = "read by the tables both shells are checked against; the desktop itself reads `lines` and `uncertain`"))]
    pub fields: BTreeMap<String, Vec<u8>>,
    /// Each field's first line by the strict rule as written, with its folds: what `chosen_head` hands mail-parser.
    pub lines: BTreeMap<String, Vec<u8>>,
    /// The fields that are not certain, lower case.
    pub uncertain: BTreeSet<String>,
    /// Where the line that ends the header starts (the length of the text where nothing ends it).
    #[cfg_attr(not(test), expect(dead_code, reason = "read by the tables both shells are checked against; the desktop itself reads `lines` and `uncertain`"))]
    pub head_end: usize,
    /// Where the body starts (the length of the text where nothing ends the header).
    #[cfg_attr(not(test), expect(dead_code, reason = "read by the tables both shells are checked against; the desktop itself reads `lines` and `uncertain`"))]
    pub body_start: usize,
}

/// One line as the reading walks it, for the readers built on it (`read_header_block`, `named_header_lines`).
enum Step<'a> {
    /// A field line by the strict rule, and its name.
    Field(Line<'a>, String),
    /// A fold of the field read just before (by mail-parser's reading: under any line it takes for a field).
    Fold(Line<'a>),
    /// No field line by the rule.
    Other(Line<'a>),
    /// The line that ends the header.
    End(Line<'a>),
    /// A line after an end that is not clean, before the first clean empty line: only counted.
    Past(Line<'a>),
}

/// Walks a header block line by line, as `readHeaderBlock` in `headerLines.ts` does.
fn walk<'a>(text: &'a [u8], mut each: impl FnMut(Step<'a>)) {
    let mut in_parser_field = false;
    let mut at = 0;
    while let Some(line) = line_at(text, at) {
        at = line.end();
        if line.folds() && in_parser_field {
            each(Step::Fold(line));
            continue;
        }
        if line.blank() {
            let clean = line.clean_end();
            each(Step::End(line));
            if !clean {
                while let Some(next) = line_at(text, at) {
                    if next.clean_end() {
                        break;
                    }
                    at = next.end();
                    each(Step::Past(next));
                }
            }
            return;
        }
        in_parser_field = parser_field(line.content);
        match (line.folds(), strict_name(line.content)) {
            (false, Some(name)) => each(Step::Field(line, name)),
            _ => each(Step::Other(line)),
        }
    }
}

/// Reads a text that begins with a header block (a whole message, a part, or a header alone). Pure, linear in
/// what it reads.
pub(crate) fn read_header_block(text: &[u8]) -> HeaderReading {
    let mut fields: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut strict: BTreeMap<String, usize> = BTreeMap::new();
    let mut lenient: BTreeMap<String, usize> = BTreeMap::new();
    let mut lines: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    // Fields one of whose lines holds a carriage return that ends no line: a reader that takes it for a line end
    // reads another value (mail-parser reads `From: a@x.org\r\rReply-To: b@y.org` as the sender `b@y.org`).
    let mut split: BTreeSet<String> = BTreeSet::new();
    let mut current: Option<(String, Vec<u8>)> = None;
    let mut current_line: Option<(String, Vec<u8>)> = None;
    let mut head_end = text.len();
    let mut body_start = text.len();
    fn count(content: &[u8], lenient: &mut BTreeMap<String, usize>) {
        for name in lenient_names(content) {
            *lenient.entry(name).or_default() += 1;
        }
    }
    let close = |current: &mut Option<(String, Vec<u8>)>, fields: &mut BTreeMap<String, Vec<u8>>| {
        if let Some((name, value)) = current.take() {
            fields.entry(name).or_insert(value);
        }
    };
    let close_line = |current: &mut Option<(String, Vec<u8>)>, lines: &mut BTreeMap<String, Vec<u8>>| {
        if let Some((name, line)) = current.take() {
            lines.entry(name).or_insert(line);
        }
    };
    walk(text, |step| match step {
        Step::Field(line, name) => {
            count(line.content, &mut lenient);
            close(&mut current, &mut fields);
            close_line(&mut current_line, &mut lines);
            *strict.entry(name.clone()).or_default() += 1;
            if line.content.contains(&b'\r') {
                split.insert(name.clone());
            }
            let colon = line.content.iter().position(|b| *b == b':').unwrap_or(line.content.len());
            current = Some((name.clone(), line.content[colon + 1..].to_vec()));
            current_line = Some((name, line.raw.to_vec()));
        }
        Step::Fold(line) => {
            // Under a field the rule reads, a fold continues it (RFC 5322 2.2.3): a name at its start is part of the
            // value (the folded `h=` list of a signature), never a field. Only what follows a lone CR counts.
            if current.is_some() {
                count(behind_a_lone_cr(line.content), &mut lenient);
            } else {
                count(line.content, &mut lenient);
            }
            if let Some((name, value)) = current.as_mut() {
                if line.content.contains(&b'\r') {
                    split.insert(name.clone());
                }
                value.push(b' ');
                let lead = line.content.iter().take_while(|b| matches!(b, b' ' | b'\t')).count();
                value.extend_from_slice(&line.content[lead..]);
            }
            if let Some((_, raw)) = current_line.as_mut() {
                raw.extend_from_slice(line.raw);
            }
        }
        Step::Other(line) => {
            count(line.content, &mut lenient);
            close(&mut current, &mut fields);
            close_line(&mut current_line, &mut lines);
        }
        Step::End(line) => {
            close(&mut current, &mut fields);
            close_line(&mut current_line, &mut lines);
            head_end = line.start;
            body_start = line.end();
        }
        Step::Past(line) => count(line.content, &mut lenient),
    });
    close(&mut current, &mut fields);
    close_line(&mut current_line, &mut lines);
    let mut uncertain = split;
    for (name, n) in &strict {
        if *n > 1 || lenient.get(name) != Some(n) {
            uncertain.insert(name.clone());
        }
    }
    for (name, n) in &lenient {
        if strict.get(name).copied().unwrap_or(0) != *n {
            uncertain.insert(name.clone());
        }
    }
    HeaderReading { fields, lines, uncertain, head_end, body_start }
}

/// A header block of the named fields (lower case) for mail-parser to read, out of the reading of a header block
/// or a whole message (`read_header_block`): of each, the line the rule reads (the first, as written, with its folds), and an empty line. mail-parser
/// read alone takes a field the rule does not know (`\rFrom:`) and the last of two; read over this block it reads
/// the value of the line both shells read, by its own rules for the value. Pure over the bytes.
pub(crate) fn chosen_head(reading: &HeaderReading, names: &[&str]) -> Vec<u8> {
    let mut out = Vec::new();
    for name in names {
        if let Some(line) = reading.lines.get(*name) {
            out.extend_from_slice(line);
            if !line.ends_with(b"\n") {
                out.extend_from_slice(b"\r\n");
            }
        }
    }
    out.extend_from_slice(b"\r\n");
    out
}

/// The lines of the named fields (lower case, without colon) out of a header block — or out of a whole message —
/// for the web view to read with the same rule (`readHeaderBlock`): it reads the same fields, the same values and
/// the same uncertain fields out of these lines as out of the whole text, for the named fields.
///
/// A field line of a named field goes on as sent, with its folds. A line that is no such field but in which a
/// lenient reading finds a named field goes on behind a carriage return, so the web view counts it and never takes
/// it for a field or a fold. An end that is not clean goes on as `\r\r\n`, which ends the header there whatever
/// comes before it, and so do the lines behind it that are counted. A clean end ends the lines. Pure over the bytes.
pub(crate) fn named_header_lines(text: &[u8], names: &[&str]) -> Vec<u8> {
    let named = |name: &str| names.contains(&name);
    let lenient_named = |content: &[u8]| lenient_names(content).iter().any(|name| named(name));
    let mut out = Vec::new();
    let mut keep = false;
    // Whether the line above is a field the rule reads: a fold under it continues it, and only what follows a lone
    // CR in the fold goes on to be counted, as `read_header_block` counts it.
    let mut under_field = false;
    walk(text, |step| match step {
        Step::Field(line, name) => {
            under_field = true;
            keep = named(&name);
            if keep {
                out.extend_from_slice(line.raw);
            } else if lenient_named(line.content) {
                out.push(b'\r');
                out.extend_from_slice(line.raw);
            }
        }
        Step::Fold(line) => {
            if keep {
                out.extend_from_slice(line.raw);
            } else if under_field {
                let behind = behind_a_lone_cr(line.content);
                if lenient_named(behind) {
                    out.push(b'\r');
                    out.extend_from_slice(behind);
                    out.extend_from_slice(b"\r\n");
                }
            } else if lenient_named(line.content) {
                out.push(b'\r');
                out.extend_from_slice(line.raw);
            }
        }
        Step::Other(line) => {
            under_field = false;
            keep = false;
            if lenient_named(line.content) {
                out.push(b'\r');
                out.extend_from_slice(line.raw);
            }
        }
        Step::End(line) => {
            if !line.clean_end() {
                out.extend_from_slice(b"\r\r\n");
            }
        }
        Step::Past(line) => {
            if lenient_named(line.content) {
                out.push(b'\r');
                out.extend_from_slice(line.raw);
            }
        }
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_of(value: &[u8]) -> String {
        String::from_utf8_lossy(value).trim_matches(LENIENT_BLANKS).to_string()
    }

    /// The bytes of a case of a table: `rawHex` where the block is no valid UTF-8, else `raw`.
    fn case_bytes(case: &serde_json::Value) -> Vec<u8> {
        match case["rawHex"].as_str() {
            Some(hex) => (0..hex.len()).step_by(2).map(|at| u8::from_str_radix(&hex[at..at + 2], 16).expect("hex")).collect(),
            None => case["raw"].as_str().expect("raw").as_bytes().to_vec(),
        }
    }

    /// Every case of the shared table (`headerLinesCases.json`, also read by `headerLines.test.ts` in both shells):
    /// the fields, the uncertain fields and the end, and that the lines handed on to the web view read alike.
    fn reads_every_case(json: &str) -> usize {
        let doc: serde_json::Value = serde_json::from_str(json).expect("the table parses");
        let cases = doc["cases"].as_array().expect("cases");
        for case in cases {
            let id = case["id"].as_str().unwrap_or("?");
            let raw = case_bytes(case);
            let reading = read_header_block(&raw);
            let fields: BTreeMap<String, String> = reading.fields.iter().map(|(k, v)| (k.clone(), text_of(v))).collect();
            let want: BTreeMap<String, String> =
                case["fields"].as_object().expect("fields").iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
            assert_eq!(fields, want, "fields of {id}");
            let uncertain: Vec<String> = reading.uncertain.iter().cloned().collect();
            let want: Vec<String> = case["uncertain"].as_array().expect("uncertain").iter().map(|v| v.as_str().unwrap().to_string()).collect();
            assert_eq!(uncertain, want, "uncertain fields of {id}");
            // A signed or relayed head (review 1, F5): its folds continue their fields, and no field a shell reads is
            // uncertain (one the head carries more than once, Received or a second signature, is, and nobody reads it).
            if id.starts_with("signed-") || id.starts_with("relayed-") {
                let read = ["from", "to", "cc", "reply-to", "subject", "date", "message-id", "in-reply-to", "references", "list-unsubscribe", "list-unsubscribe-post"];
                let unsure: Vec<&String> = reading.uncertain.iter().filter(|name| read.contains(&name.as_str())).collect();
                assert!(unsure.is_empty(), "{id}: {unsure:?}");
            }
            // The end as a count of UTF-16 units in the web view: the head's length there.
            let head = String::from_utf8_lossy(&raw[..reading.head_end]).encode_utf16().count();
            assert_eq!(head as u64, case["head"].as_u64().expect("head"), "end of {id}");
            let lines = named_header_lines(&raw, &["subject", "from", "to", "reply-to"]);
            assert_eq!(String::from_utf8_lossy(&lines), case["lines"].as_str().expect("lines"), "lines of {id}");
        }
        cases.len()
    }

    /// The fold forms as set down by hand, not as the generator wrote them (review 2 of mail-kopf-feldname, F9); the
    /// same list stands in `headerLines.test.ts`. Over the whole head and over the lines handed on to the web view.
    #[test]
    fn reads_the_fold_forms_as_set_down_by_hand() {
        /// A name, the head, its uncertain fields, and fields that must read so.
        type Form = (&'static str, &'static str, &'static [&'static str], &'static [(&'static str, &'static str)]);
        let forms: [Form; 6] = [
            ("lone CR in a fold", "Subject: hi\r\n x\rFrom: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n", &["from", "subject"], &[]),
            ("fold under a BOM field", "\u{feff}X: a\r\n\tFrom: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n", &["from", "x"], &[]),
            ("fold begins with To", "Subject: s\r\n To: x\r\nTo: me@x.org\r\n\r\nbody\r\n", &[], &[("to", "me@x.org"), ("subject", "s To: x")]),
            ("fold begins with From", "X:a\r\n\tFrom:b\r\nFrom: ada@x.org\r\n\r\nbody\r\n", &[], &[("from", "ada@x.org")]),
            ("fold begins with Reply-To", "From: a@x.org\r\nX-Note: n\r\n\tReply-To: r@x.org\r\nReply-To: list@lists.example\r\n\r\nbody\r\n", &[], &[("from", "a@x.org"), ("reply-to", "list@lists.example")]),
            ("oversigned DKIM list", "DKIM-Signature: v=1; d=example.org;\r\n\th=from:from:reply-to:subject:\r\n\t to:to:cc;\r\n\tb=AbCd\r\nFrom: Ada <ada@example.org>\r\nTo: bob@example.net\r\nSubject: s\r\n\r\nbody\r\n", &[], &[("from", "Ada <ada@example.org>"), ("to", "bob@example.net")]),
        ];
        let named = ["subject", "from", "to", "reply-to"];
        for (name, raw, uncertain, fields) in forms {
            let reading = read_header_block(raw.as_bytes());
            let got: Vec<&str> = reading.uncertain.iter().map(String::as_str).collect();
            assert_eq!(got, uncertain, "uncertain fields of {name}");
            for (field, value) in fields {
                assert_eq!(reading.fields.get(*field).map(|v| text_of(v)).as_deref(), Some(*value), "{field} of {name}");
            }
            let lines = read_header_block(&named_header_lines(raw.as_bytes(), &named));
            let got: Vec<&str> = lines.uncertain.iter().map(String::as_str).filter(|n| named.contains(n)).collect();
            let want: Vec<&str> = uncertain.iter().copied().filter(|n| named.contains(n)).collect();
            assert_eq!(got, want, "uncertain fields of {name} over the lines handed on");
        }
    }

    #[test]
    fn reads_every_shared_case_as_the_web_view() {
        assert!(reads_every_case(include_str!("../../../../packages/ui/src/mail/headerLinesCases.json")) >= 30);
    }

    #[test]
    fn reads_a_corpus_of_random_heads_as_the_web_view() {
        assert_eq!(reads_every_case(include_str!("../../../../packages/ui/src/mail/headerLinesFuzz.json")), 2000);
    }

    /// Where this rule ends a header, mail-parser ends it too, and a field the rule reads once and holds certain is
    /// the one mail-parser reads: over every case of both tables.
    #[test]
    fn ends_the_header_where_mail_parser_does() {
        for json in [include_str!("../../../../packages/ui/src/mail/headerLinesCases.json"), include_str!("../../../../packages/ui/src/mail/headerLinesFuzz.json")] {
            let doc: serde_json::Value = serde_json::from_str(json).unwrap();
            for case in doc["cases"].as_array().unwrap() {
                let mut raw = case_bytes(case);
                raw.extend_from_slice(b"\r\nbody-marker\r\n");
                let reading = read_header_block(&raw);
                // mail-parser reads no message out of a few heads (one that is all blanks): then it shows nothing,
                // and the rule may read nothing certain that it would show.
                let Some(message) = mail_parser::MessageParser::default().parse(&raw[..]) else {
                    for name in ["from", "reply-to", "to", "subject"] {
                        assert!(reading.uncertain.contains(name) || !reading.fields.contains_key(name), "{} reads {name}, mail-parser no message", case["id"]);
                    }
                    continue;
                };
                let parser_body = message.root_part().offset_body() as usize;
                if reading.body_start < raw.len() {
                    assert_eq!(parser_body, reading.body_start, "end of {}", case["id"]);
                }
                for name in ["from", "reply-to", "to"] {
                    if reading.uncertain.contains(name) || !reading.fields.contains_key(name) {
                        continue;
                    }
                    let theirs: Vec<&[u8]> = message.headers().iter().filter(|h| h.name().as_str().eq_ignore_ascii_case(name)).map(|h| h.raw_value()).collect();
                    assert!(theirs.len() <= 1, "{} read {name} {} times", case["id"], theirs.len());
                }
            }
        }
    }

    /// Over mail-parser's header limits (1.0.6: a header block over 1 MiB, more than 65 536 fields in a message) the
    /// rule and mail-parser part: the rule reads every field, mail-parser skips the fields past the limit and marks
    /// the part (`HEADER_LIMIT`). The end of the header stays the same. Each field the rule holds certain and
    /// mail-parser skips is named here with what the surface does with it (review sec-0-9-11-1, F2).
    #[test]
    fn past_mail_parsers_limits_the_rule_reads_what_mail_parser_skips() {
        let padding = format!("X-Pad: {}\r\n", "a".repeat(50)).repeat(1_100_000 / 58);
        let over_a_mib = format!("From: a@x.org\r\nSubject: s\r\n{padding}To: b@y.org\r\nReply-To: r@y.org\r\n\r\nbody-marker\r\n");
        let many = "X: 1\r\n".repeat(70_000);
        let many_fields = format!("From: a@x.org\r\nSubject: s\r\n{many}To: b@y.org\r\nReply-To: r@y.org\r\n\r\nbody-marker\r\n");
        for (label, raw) in [("over 1 MiB", over_a_mib), ("over 65 536 fields", many_fields)] {
            let raw = raw.as_bytes();
            let reading = read_header_block(raw);
            let message = mail_parser::MessageParser::default().parse(raw).expect(label);
            assert_eq!(message.root_part().offset_body() as usize, reading.body_start, "end of {label}");
            assert!(message.root_part().flags().contains(mail_parser::PartFlags::HEADER_LIMIT), "{label} is marked");
            let theirs = |name: &str| message.headers().iter().any(|h| h.name().as_str().eq_ignore_ascii_case(name));
            for name in ["from", "subject", "to", "reply-to"] {
                assert!(reading.fields.contains_key(name) && !reading.uncertain.contains(name), "{label}: the rule reads {name}");
            }
            // Before the limit: both read From and Subject.
            assert!(theirs("from") && theirs("subject"), "{label}");
            // Past it, mail-parser skips To and Reply-To. Verdict: the surface reads neither from this parse. From,
            // To and Reply-To of the reader and of a reply come from the rule (`shown_head_lines`, `chosen_head`,
            // whose few lines stay far under every limit), so they still show; this parse gives only the body and
            // the files, and a part it marks is said to be not read in full.
            assert!(!theirs("to") && !theirs("reply-to"), "{label}: mail-parser skips To and Reply-To");
            let chosen = chosen_head(&reading, &["from", "subject", "to", "reply-to"]);
            let head = mail_parser::MessageParser::default().parse(&chosen).expect(label);
            assert!(!head.root_part().flags().contains(mail_parser::PartFlags::HEADER_LIMIT), "{label}: the chosen lines are under the limits");
            assert_eq!(head.to().and_then(|a| a.first()).and_then(|a| a.address()), Some("b@y.org"), "{label}");
        }
    }

    /// Linear, as the TypeScript side: a head of 1 MB of fields, one of 1 MB of carriage returns, one of 1 MB of fold
    /// lines and a line of 1 MB of blanks are read, and their named lines chosen, in well under a second each.
    #[test]
    fn stays_linear_on_a_head_of_1_mb() {
        let fields = format!("X-Long: {}\r\n", "a".repeat(60));
        let big = format!("From: a@x.org\r\n{}\r\nbody\r\n", fields.repeat(1_000_000 / fields.len() + 1));
        let crs = format!("From: a@x.org\r\n{}\nbody\r\n", "\r".repeat(1_000_000));
        let folds = format!("To: a@x.org,\r\n{}\r\n", " b@y.org,\r\n".repeat(1_000_000 / 11 + 1));
        // A line of 1 MB of blanks with no colon after them, as in headerLines.test.ts.
        let blanks = format!("From: a@x.org\r\n{}x\r\n\r\n", "\x0c \t".repeat(1_000_000 / 3 + 1));
        for block in [big, crs, folds, blanks] {
            let start = std::time::Instant::now();
            let reading = read_header_block(block.as_bytes());
            let _ = chosen_head(&reading, &["from", "to", "reply-to", "subject"]);
            let _ = named_header_lines(block.as_bytes(), &["from", "to", "reply-to", "subject"]);
            assert!(start.elapsed() < std::time::Duration::from_secs(1), "{:?}", start.elapsed());
        }
    }
}
