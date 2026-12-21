//! SMTP submission (mail-client E3): a small, hand-rolled SMTP client over the
//! SAME rustls-on-TcpStream stack as `mail_imap` (OpenSSL-free, no extra async
//! dependency). Supports STARTTLS (port 587) and implicit TLS (port 465),
//! AUTH PLAIN/LOGIN with EHLO capability negotiation, and a text+html MIME
//! built with mail-builder. Runs inside
//! spawn_blocking. Plainva speaks SMTP only to SUBMIT the user's own outgoing
//! mail through their provider — no relaying, no listener.
//!
//! The protocol helpers (reply parsing, DATA dot-stuffing, MIME building) are
//! pure and unit-tested; the live socket exchange is verified natively.

use base64::Engine as _;
use mail_builder::headers::content_type::ContentType;
use mail_builder::mime::MimePart;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

/// Either a plain TCP stream (before STARTTLS) or a rustls stream after it.
enum SmtpStream {
    Plain(TcpStream),
    Tls(Box<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>),
}

impl Read for SmtpStream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            SmtpStream::Plain(s) => s.read(buf),
            SmtpStream::Tls(s) => s.read(buf),
        }
    }
}

impl Write for SmtpStream {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        match self {
            SmtpStream::Plain(s) => s.write(buf),
            SmtpStream::Tls(s) => s.write(buf),
        }
    }
    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            SmtpStream::Plain(s) => s.flush(),
            SmtpStream::Tls(s) => s.flush(),
        }
    }
}

/// TLS config: full chain verification for real hosts, accept-any for loopback
/// (a local Proton Mail Bridge on 127.0.0.1:1025 presents a self-signed cert
/// that a network attacker could never substitute). Shared with the IMAP
/// transport (`mail_imap::tls_config_for`).
fn tls_config(host: &str) -> rustls::ClientConfig {
    crate::mail_imap::tls_config_for(host)
}

/// Parses the leading 3-digit status code of an SMTP reply line. Pure.
fn reply_code(line: &str) -> Option<u16> {
    line.get(0..3).and_then(|c| c.parse::<u16>().ok())
}

/// True when this reply line is the LAST of a (possibly multi-line) reply:
/// the 4th char is a space, not a hyphen ("250-foo" continues, "250 foo" ends).
fn is_final_reply_line(line: &str) -> bool {
    line.as_bytes().get(3).map(|b| *b == b' ').unwrap_or(true)
}

/// DATA payload dot-stuffing (RFC 5321 §4.5.2): a line starting with '.' gets
/// an extra leading '.', so the message body can never contain the "\r\n.\r\n"
/// terminator by accident. Input uses CRLF line endings. Pure.
fn dot_stuff(body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len());
    let mut at_line_start = true;
    for &b in body {
        if at_line_start && b == b'.' {
            out.push(b'.');
        }
        out.push(b);
        at_line_start = b == b'\n';
    }
    out
}

/// A mailbox of an address field: its display name (unquoted) and its address as written.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Mailbox {
    pub name: Option<String>,
    pub address: String,
}

/// An address field read into its mailboxes, by the rules of `parseAddressList`
/// (`packages/ui/src/mail/addressList.ts`); both are held to the cases in
/// `packages/ui/src/mail/addressListCases.json`. A comma or a semicolon separates
/// two mailboxes outside a quoted string, a comment and `<…>`; a colon there and
/// outside a domain literal (`user@[IPv6:2001:db8::1]`) opens a group (its name
/// dropped, its members kept), but not after an `@`, a `<` or a `>` of the same
/// entry, which is then unreadable as a whole; a field with a line break (CR or
/// LF) gives no mailbox; an opener that never closes is plain text
/// (`plain_openers`); the address is what the LAST `<…>` outside quotes and
/// comments holds; a blank is `is_blank`. Pure.
pub(crate) fn parse_address_list(field: &str) -> Vec<Mailbox> {
    // No header holds a line break: one here is a line run into the next, and what
    // follows it must never decide where a mail goes (review mail-antwort-nachzug-3, H1).
    if field.contains(['\r', '\n']) {
        return Vec::new();
    }
    let mut entries: Vec<(String, bool)> = Vec::new();
    let mut current = String::new();
    let chars: Vec<char> = field.chars().collect();
    let plain = plain_openers(&chars, true);
    let (mut quoted, mut escaped, mut comment, mut angle, mut literal) = (false, false, 0u32, false, false);
    let (mut not_phrase, mut broken) = (false, false);
    for (i, &c) in chars.iter().enumerate() {
        if escaped {
            current.push(c);
            escaped = false;
            continue;
        }
        if (quoted || comment > 0) && c == '\\' {
            current.push(c);
            escaped = true;
            continue;
        }
        if quoted {
            current.push(c);
            if c == '"' {
                quoted = false;
            }
            continue;
        }
        if comment > 0 {
            current.push(c);
            if c == '(' {
                comment += 1;
            } else if c == ')' {
                comment -= 1;
            }
            continue;
        }
        if literal {
            current.push(c);
            if c == ']' {
                literal = false;
            }
            continue;
        }
        if plain[i] {
            current.push(c);
            if c == '<' {
                not_phrase = true;
            }
            continue;
        }
        match c {
            '"' => quoted = true,
            '(' => comment = 1,
            // A domain literal stands only right after an `@`, as in `addressList.ts`: a `[` in a name is plain text.
            '[' if !angle && current.ends_with('@') => literal = true,
            '<' if !angle => angle = true,
            '>' if angle => angle = false,
            ',' | ';' if !angle => {
                entries.push((std::mem::take(&mut current), broken));
                not_phrase = false;
                broken = false;
                continue;
            }
            // A group's name is a phrase and holds no `@`, `<` or `>`: after one, a
            // colon opens no group and leaves the entry unreadable as a whole.
            ':' if !angle => {
                if !not_phrase {
                    current.clear();
                    continue;
                }
                broken = true;
            }
            _ => {}
        }
        if matches!(c, '@' | '<' | '>') {
            not_phrase = true;
        }
        current.push(c);
    }
    entries.push((current, broken));
    entries
        .iter()
        .map(|(entry, broken)| (entry.trim_matches(is_blank), *broken))
        .filter(|(entry, _)| !entry.is_empty())
        .map(|(entry, broken)| {
            if broken {
                // Read as written, which is no address: never the last `<…>` of a line run into the next.
                Mailbox { name: None, address: phrase(&entry.chars().collect::<Vec<char>>(), false) }
            } else {
                mailbox_of(entry)
            }
        })
        .filter(|mailbox| !mailbox.address.is_empty() || mailbox.name.is_some())
        .collect()
}

/// How far `plain_openers` reads; past it the rest reads as written (a bound, not a rule).
const PLAIN_ROUNDS: usize = 64;

/// The positions of `chars` whose opener never closes and is taken as plain
/// text, by the rules of `parse_address_list`: where `field`, a `<` and a domain
/// literal (a quote or a comment there still swallows the rest: its text may be a
/// name and must never become a mailbox); else a quote and a comment. Each round
/// takes the innermost such opener still open at the end, as `plainOpeners` in
/// `addressList.ts` does. Pure.
fn plain_openers(chars: &[char], field: bool) -> Vec<bool> {
    let mut plain = vec![false; chars.len()];
    for _ in 0..PLAIN_ROUNDS {
        let mut open: Vec<(usize, bool)> = Vec::new();
        let (mut quoted, mut escaped, mut comment, mut angle, mut literal) = (false, false, 0u32, false, false);
        for (i, &c) in chars.iter().enumerate() {
            if escaped {
                escaped = false;
                continue;
            }
            if (quoted || comment > 0) && c == '\\' {
                escaped = true;
                continue;
            }
            if quoted {
                if c == '"' {
                    quoted = false;
                    open.pop();
                }
                continue;
            }
            if comment > 0 {
                if c == '(' {
                    comment += 1;
                    open.push((i, !field));
                } else if c == ')' {
                    comment -= 1;
                    open.pop();
                }
                continue;
            }
            if literal {
                if c == ']' {
                    literal = false;
                    open.pop();
                }
                continue;
            }
            if plain[i] {
                continue;
            }
            match c {
                '"' => {
                    quoted = true;
                    open.push((i, !field));
                }
                '(' => {
                    comment = 1;
                    open.push((i, !field));
                }
                '[' if field && !angle && i > 0 && chars[i - 1] == '@' => {
                    literal = true;
                    open.push((i, true));
                }
                '<' if field && !angle => {
                    angle = true;
                    open.push((i, true));
                }
                '>' if field && angle => {
                    angle = false;
                    open.pop();
                }
                _ => {}
            }
        }
        match open.iter().rev().find(|(_, mark)| *mark) {
            Some(&(i, _)) => plain[i] = true,
            None => break,
        }
    }
    plain
}

/// One entry: the last `<…>` outside quotes and comments and the name before it,
/// as `mailboxOf` in `addressList.ts` reads a header (never a shown text, which
/// only the web view reads).
fn mailbox_of(entry: &str) -> Mailbox {
    let chars: Vec<char> = entry.chars().collect();
    match last_angle(&chars) {
        None => Mailbox { name: None, address: phrase(&chars, false) },
        Some((o, c)) => {
            let name = phrase(&chars[..o], true);
            Mailbox {
                name: (!name.is_empty()).then_some(name),
                address: chars[o + 1..c].iter().collect::<String>().trim_matches(is_blank).to_string(),
            }
        }
    }
}

/// The last `<…>` of `chars` outside quotes and comments. Pure.
fn last_angle(chars: &[char]) -> Option<(usize, usize)> {
    let (mut quoted, mut escaped, mut comment) = (false, false, 0u32);
    let mut open: Option<usize> = None;
    let mut found: Option<(usize, usize)> = None;
    for (i, &c) in chars.iter().enumerate() {
        if escaped {
            escaped = false;
            continue;
        }
        if (quoted || comment > 0) && c == '\\' {
            escaped = true;
            continue;
        }
        if quoted {
            if c == '"' {
                quoted = false;
            }
            continue;
        }
        if comment > 0 {
            if c == '(' {
                comment += 1;
            } else if c == ')' {
                comment -= 1;
            }
            continue;
        }
        match c {
            '"' => quoted = true,
            '(' => comment = 1,
            '<' => open = Some(i),
            '>' => {
                if let Some(o) = open.take() {
                    found = Some((o, i));
                }
            }
            _ => {}
        }
    }
    found
}

/// The text of a phrase: comments left out; quoted parts unquoted where `unquote`.
fn phrase(text: &[char], unquote: bool) -> String {
    // A name's quote or comment that never closes is plain text in it; an address's is left out, as before.
    let plain = if unquote { plain_openers(text, false) } else { vec![false; text.len()] };
    let mut out = String::new();
    let (mut quoted, mut escaped, mut comment) = (false, false, 0u32);
    for (i, &c) in text.iter().enumerate() {
        if escaped {
            if comment == 0 {
                out.push(c);
            }
            escaped = false;
            continue;
        }
        if (quoted || comment > 0) && c == '\\' {
            escaped = true;
            if !unquote && comment == 0 {
                out.push(c);
            }
            continue;
        }
        if quoted {
            if c == '"' {
                quoted = false;
                if !unquote {
                    out.push(c);
                }
            } else {
                out.push(c);
            }
            continue;
        }
        if comment > 0 {
            if c == '(' {
                comment += 1;
            } else if c == ')' {
                comment -= 1;
            }
            continue;
        }
        if plain[i] {
            out.push(c);
            continue;
        }
        match c {
            '"' => {
                quoted = true;
                if !unquote {
                    out.push(c);
                }
            }
            '(' => comment = 1,
            _ => out.push(c),
        }
    }
    out.split(is_blank).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ")
}

/// A blank of an address field: Unicode's White_Space and U+FEFF, the same set as
/// `BLANKS` in `addressList.ts` (JavaScript's `\s` holds U+FEFF but not U+0085,
/// `char::is_whitespace` the other way round). Pure.
fn is_blank(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// The envelope addresses of a recipient field. Pure.
fn split_recipients(to: &str) -> Vec<String> {
    parse_address_list(to).into_iter().map(|mailbox| mailbox.address).filter(|address| !address.is_empty()).collect()
}

/// An address header for mail-builder: every mailbox of the field with its name,
/// which mail-builder quotes or encodes (RFC 5322, 2047). Before, the whole field
/// went in as ONE address without a name and came out as `<Ben <ben@x>>` or
/// `<a@x, b@y>`. A field without a mailbox goes in as it is.
pub(crate) fn address_header(field: &str) -> mail_builder::headers::address::Address<'static> {
    let mailboxes = parse_address_list(field);
    if mailboxes.is_empty() {
        return field.trim().to_string().into();
    }
    mail_builder::headers::address::Address::new_list(
        mailboxes
            .into_iter()
            .map(|mailbox| mail_builder::headers::address::Address::new_address(mailbox.name, mailbox.address))
            .collect(),
    )
}

/// An outgoing attachment (mail-client E5): base64 content decoded in Rust.
#[derive(serde::Deserialize)]
pub struct MailAttachment {
    pub name: String,
    pub mime: String,
    #[serde(rename = "contentBase64")]
    pub content_base64: String,
}

pub(crate) fn validate_headers(values: &[&str]) -> Result<(), String> {
    if values.iter().any(|value| value.contains(['\r', '\n', '\0'])) {
        return Err("Invalid mail header".into());
    }
    Ok(())
}

fn validate_attachment(attachment: &MailAttachment) -> Result<(), String> {
    validate_headers(&[&attachment.name, &attachment.mime])?;
    let token = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b));
    if !attachment.mime.split_once('/').is_some_and(|(kind, subtype)| token(kind) && token(subtype)) {
        return Err("Invalid attachment header".into());
    }
    Ok(())
}

/// Adds the decoded attachments to a mail-builder message. Shared by send +
/// draft (E5/E6).
pub fn attach_all<'a>(
    mut builder: mail_builder::MessageBuilder<'a>,
    attachments: &'a [MailAttachment],
) -> Result<mail_builder::MessageBuilder<'a>, String> {
    for a in attachments {
        validate_attachment(a)?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(a.content_base64.trim())
            .map_err(|e| format!("attachment decode failed: {e}"))?;
        builder = builder.attachment(a.mime.clone(), a.name.clone(), bytes);
    }
    Ok(builder)
}

/// Builds the outgoing message MIME (From + To + Cc + text[/html] + attachments).
/// Bcc is deliberately NOT a header — it only rides the SMTP envelope. Pure.
fn build_send_mime(from: &str, to: &str, cc: &str, subject: &str, text: &str, html: Option<&str>, attachments: &[MailAttachment]) -> Result<Vec<u8>, String> {
    validate_headers(&[from, to, cc, subject])?;
    let mut builder = mail_builder::MessageBuilder::new()
        .from(address_header(from))
        .to(address_header(to))
        .subject(subject.to_string())
        .text_body(text.to_string());
    if !cc.trim().is_empty() {
        builder = builder.cc(address_header(cc));
    }
    if let Some(html) = html {
        builder = builder.html_body(html.to_string());
    }
    builder = attach_all(builder, attachments)?;
    builder
        .write_to_vec()
        .map_err(|e| format!("mime build failed: {e}"))
}

/// Builds a standards-compliant iMIP invitation message: the calendar rides as
/// an INLINE `text/calendar; method=REQUEST` part inside multipart/alternative
/// (exactly how Google Calendar sends it), so Gmail and other clients render it
/// as an event with an RSVP card — not merely as an attachment. A `.ics` copy is
/// also attached for clients that prefer that. Pure.
#[allow(clippy::too_many_arguments)]
fn build_invite_mime(
    from: &str,
    to: &str,
    cc: &str,
    subject: &str,
    text: &str,
    html: Option<&str>,
    ics: &str,
    method: &str,
    attachments: &[MailAttachment],
) -> Result<Vec<u8>, String> {
    validate_headers(&[from, to, cc, subject, method])?;
    if method.is_empty() || !method.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-') {
        return Err("Invalid calendar method".into());
    }
    let cal_ct = || {
        ContentType::new("text/calendar")
            .attribute("method", method.to_string())
            .attribute("charset", "utf-8")
    };
    // Order: text/plain, text/html (when present), then the text/calendar invite
    // LAST (as Google Calendar sends it) so clients render the RSVP card while
    // still offering a formatted message body.
    let mut alt_parts = vec![MimePart::new("text/plain", text.to_string())];
    if let Some(h) = html {
        alt_parts.push(MimePart::new("text/html", h.to_string()));
    }
    alt_parts.push(MimePart::new(cal_ct(), ics.to_string()));
    let alternative = MimePart::new("multipart/alternative", alt_parts);
    let mut parts = vec![
        alternative,
        MimePart::new(cal_ct(), ics.to_string()).attachment("invite.ics"),
    ];
    for a in attachments {
        validate_attachment(a)?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(a.content_base64.trim())
            .map_err(|e| format!("attachment decode failed: {e}"))?;
        parts.push(MimePart::new(a.mime.clone(), bytes).attachment(a.name.clone()));
    }
    let root = MimePart::new("multipart/mixed", parts);
    let mut builder = mail_builder::MessageBuilder::new()
        .from(address_header(from))
        .to(address_header(to))
        .subject(subject.to_string());
    if !cc.trim().is_empty() {
        builder = builder.cc(address_header(cc));
    }
    builder
        .body(root)
        .write_to_vec()
        .map_err(|e| format!("mime build failed: {e}"))
}

fn read_reply(stream: &mut SmtpStream) -> Result<(u16, String), String> {
    let mut buf = Vec::new();
    let mut byte = [0u8; 1];
    let mut lines = String::new();
    loop {
        // Read a single CRLF-terminated line.
        buf.clear();
        loop {
            let n = stream.read(&mut byte).map_err(|e| format!("smtp read failed: {e}"))?;
            if n == 0 {
                return Err("smtp connection closed".into());
            }
            if byte[0] == b'\n' {
                break;
            }
            if byte[0] != b'\r' {
                buf.push(byte[0]);
            }
        }
        let line = String::from_utf8_lossy(&buf).to_string();
        let code = reply_code(&line).ok_or_else(|| format!("bad smtp reply: {line}"))?;
        lines.push_str(&line);
        lines.push('\n');
        if is_final_reply_line(&line) {
            return Ok((code, lines));
        }
    }
}

fn cmd(stream: &mut SmtpStream, line: &str, expect: u16) -> Result<String, String> {
    if line.contains(['\r', '\n', '\0']) {
        return Err("Invalid SMTP command".into());
    }
    stream
        .write_all(format!("{line}\r\n").as_bytes())
        .map_err(|e| format!("smtp write failed: {e}"))?;
    stream.flush().map_err(|e| format!("smtp flush failed: {e}"))?;
    let (code, text) = read_reply(stream)?;
    if code != expect && !(expect == 250 && (code == 250 || code == 251)) {
        return Err(format!("smtp error ({code}): {}", text.trim()));
    }
    Ok(text)
}

/** AUTH mechanisms advertised by an EHLO reply, case-insensitive. */
fn auth_mechanisms(ehlo: &str) -> Vec<String> {
    ehlo.lines()
        .filter_map(|line| {
            let upper = line.to_ascii_uppercase();
            let rest = upper
                .strip_prefix("250-AUTH ")
                .or_else(|| upper.strip_prefix("250 AUTH "))
                .or_else(|| upper.strip_prefix("250-AUTH="))
                .or_else(|| upper.strip_prefix("250 AUTH="))?;
            Some(rest.split_whitespace().map(str::to_string).collect::<Vec<_>>())
        })
        .flatten()
        .collect()
}

/// The verdict on the server's reply to AUTH XOAUTH2 (finding 2026-12-18).
/// 535, 534 and 530 refuse the sign-in; a 4xx (454 "try again later", 421
/// "service not available") refuses it FOR NOW, and was read as a refused
/// sign-in until now. Any other code says nothing about the sign-in.
pub(crate) fn smtp_xoauth2_outcome(code: u16) -> Result<(), String> {
    match code {
        235 => Ok(()),
        530 | 534 | 535 => Err("MAIL_OAUTH_REJECTED".into()),
        400..=499 => Err(format!("MAIL_AUTH_UNAVAILABLE: smtp error ({code})")),
        other => Err(format!("SMTP XOAUTH2 authentication ended with reply {other}")),
    }
}

fn authenticate(stream: &mut SmtpStream, ehlo: &str, user: &str, pass: &str, auth: Option<crate::mail_imap::MailAuth>) -> Result<(), String> {
    let mechanisms = auth_mechanisms(ehlo);
    if auth == Some(crate::mail_imap::MailAuth::Xoauth2) {
        if !mechanisms.iter().any(|m| m == "XOAUTH2") { return Err("The mail server does not support XOAUTH2".into()); }
        let payload = base64::engine::general_purpose::STANDARD.encode(crate::mail_imap::oauth_payload(user, pass)?);
        stream.write_all(format!("AUTH XOAUTH2 {payload}\r\n").as_bytes()).map_err(|_| "SMTP authentication connection failed".to_string())?;
        stream.flush().map_err(|_| "SMTP authentication connection failed".to_string())?;
        let (mut code, _) = read_reply(stream).map_err(|_| "SMTP authentication connection failed".to_string())?;
        if code == 334 {
            stream.write_all(b"\r\n").map_err(|_| "SMTP authentication connection failed".to_string())?;
            stream.flush().map_err(|_| "SMTP authentication connection failed".to_string())?;
            code = read_reply(stream).map_err(|_| "SMTP authentication connection failed".to_string())?.0;
        }
        return smtp_xoauth2_outcome(code);
    }
    if mechanisms.iter().any(|m| m == "PLAIN") {
        let payload = base64::engine::general_purpose::STANDARD.encode(format!("\0{user}\0{pass}").as_bytes());
        stream.write_all(format!("AUTH PLAIN {payload}\r\n").as_bytes()).map_err(|e| format!("smtp write failed: {e}"))?;
        stream.flush().map_err(|e| format!("smtp flush failed: {e}"))?;
        let (code, text) = read_reply(stream)?;
        if code == 235 { return Ok(()); }
        // Some servers request the initial response on a second line.
        if code == 334 {
            cmd(stream, &payload, 235)?;
            return Ok(());
        }
        return Err(format!("smtp AUTH PLAIN rejected ({code}): {}", text.trim()));
    }
    if mechanisms.iter().any(|m| m == "LOGIN") || mechanisms.is_empty() {
        // Empty capability list keeps compatibility with servers that accept
        // LOGIN but fail to advertise AUTH (common with local bridges).
        cmd(stream, "AUTH LOGIN", 334)?;
        cmd(stream, &base64::engine::general_purpose::STANDARD.encode(user.as_bytes()), 334)?;
        cmd(stream, &base64::engine::general_purpose::STANDARD.encode(pass.as_bytes()), 235)?;
        return Ok(());
    }
    Err(format!(
        "smtp server offers no password mechanism supported by Plainva (offered: {})",
        mechanisms.join(", ")
    ))
}

fn wrap_tls(tcp: TcpStream, host: &str) -> Result<SmtpStream, String> {
    let server_name = rustls::pki_types::ServerName::try_from(host.to_string())
        .map_err(|e| format!("invalid server name: {e}"))?;
    let conn = rustls::ClientConnection::new(Arc::new(tls_config(host)), server_name)
        .map_err(|e| format!("tls setup failed: {e}"))?;
    Ok(SmtpStream::Tls(Box::new(rustls::StreamOwned::new(conn, tcp))))
}

/// Submits one outgoing message. `from` is the envelope sender + From header,
/// `to` a comma-separated recipient list. STARTTLS on 587, implicit TLS on 465.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_send(
    host: String,
    port: u16,
    user: String,
    pass: String,
    auth: Option<crate::mail_imap::MailAuth>,
    from: String,
    to: String,
    subject: String,
    text: String,
    html: Option<String>,
    attachments: Option<Vec<MailAttachment>>,
    // When present, the message carries this iCalendar text as an inline
    // `text/calendar; method=…` invitation (iMIP), so Gmail renders it as an
    // event (mail-client E6 / calendar #7).
    calendar: Option<String>,
    calendar_method: Option<String>,
    // Cc rides both the header and the envelope; Bcc only the envelope.
    cc: Option<String>,
    bcc: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cc_str = cc.unwrap_or_default();
        let bcc_str = bcc.unwrap_or_default();
        // Envelope recipients = To + Cc + Bcc; the message headers carry To + Cc.
        let mut recipients = split_recipients(&to);
        recipients.extend(split_recipients(&cc_str));
        recipients.extend(split_recipients(&bcc_str));
        if recipients.is_empty() {
            return Err("no recipient".into());
        }
        let atts = attachments.as_deref().unwrap_or(&[]);
        let mime = if let Some(ics) = calendar.as_deref() {
            let method = calendar_method.as_deref().unwrap_or("REQUEST");
            build_invite_mime(&from, &to, &cc_str, &subject, &text, html.as_deref(), ics, method, atts)?
        } else {
            build_send_mime(&from, &to, &cc_str, &subject, &text, html.as_deref(), atts)?
        };

        let tcp = TcpStream::connect((host.as_str(), port)).map_err(|e| format!("connect failed: {e}"))?;
        tcp.set_read_timeout(Some(Duration::from_secs(60))).map_err(|e| format!("socket setup failed: {e}"))?;
        tcp.set_write_timeout(Some(Duration::from_secs(60))).map_err(|e| format!("socket setup failed: {e}"))?;

        let mut stream = if port == 465 {
            // Implicit TLS: greeting arrives already encrypted.
            wrap_tls(tcp, &host)?
        } else {
            SmtpStream::Plain(tcp)
        };

        // Greeting.
        let (code, text) = read_reply(&mut stream)?;
        if code != 220 {
            return Err(format!("smtp greeting error ({code}): {}", text.trim()));
        }

        let mut ehlo = cmd(&mut stream, &format!("EHLO {}", client_ident()), 250)?;

        // STARTTLS upgrade for the submission port.
        if let SmtpStream::Plain(_) = stream {
            cmd(&mut stream, "STARTTLS", 220)?;
            let tcp = match stream {
                SmtpStream::Plain(t) => t,
                SmtpStream::Tls(_) => unreachable!(),
            };
            stream = wrap_tls(tcp, &host)?;
            ehlo = cmd(&mut stream, &format!("EHLO {}", client_ident()), 250)?;
        }

        authenticate(&mut stream, &ehlo, &user, &pass, auth)?;

        let sender = split_recipients(&from).into_iter().next().unwrap_or_else(|| from.trim().to_string());
        cmd(&mut stream, &format!("MAIL FROM:<{sender}>"), 250)?;
        for rcpt in &recipients {
            cmd(&mut stream, &format!("RCPT TO:<{rcpt}>"), 250)?;
        }
        cmd(&mut stream, "DATA", 354)?;
        let mut payload = dot_stuff(&mime);
        payload.extend_from_slice(b"\r\n.\r\n");
        stream.write_all(&payload).map_err(|e| format!("smtp data write failed: {e}"))?;
        stream.flush().map_err(|e| format!("smtp flush failed: {e}"))?;
        let (code, text) = read_reply(&mut stream)?;
        if code != 250 {
            return Err(format!("smtp send rejected ({code}): {}", text.trim()));
        }
        let _ = cmd(&mut stream, "QUIT", 221);
        Ok(())
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

fn client_ident() -> &'static str {
    "plainva.local"
}

#[cfg(test)]
mod xoauth2_outcome_tests {
    use super::smtp_xoauth2_outcome;

    #[test]
    fn only_a_refusal_code_is_a_refused_sign_in() {
        assert_eq!(smtp_xoauth2_outcome(235), Ok(()));
        for code in [530, 534, 535] { assert_eq!(smtp_xoauth2_outcome(code), Err("MAIL_OAUTH_REJECTED".to_string()), "{code}"); }
        for code in [421, 432, 454] {
            let said = smtp_xoauth2_outcome(code).unwrap_err();
            assert!(said.starts_with("MAIL_AUTH_UNAVAILABLE"), "{code}: {said}");
        }
        assert_ne!(smtp_xoauth2_outcome(504), Err("MAIL_OAUTH_REJECTED".to_string()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_reply_codes_and_continuation() {
        assert_eq!(reply_code("250 OK"), Some(250));
        assert_eq!(reply_code("235 2.7.0 Accepted"), Some(235));
        assert_eq!(reply_code("xyz"), None);
        assert!(is_final_reply_line("250 OK"));
        assert!(!is_final_reply_line("250-PIPELINING"));
        assert!(is_final_reply_line("50")); // short line = final (defensive)
    }

    #[test]
    fn dot_stuffs_leading_dots_only() {
        assert_eq!(dot_stuff(b"a\r\n.b\r\nc"), b"a\r\n..b\r\nc".to_vec());
        assert_eq!(dot_stuff(b".\r\n"), b"..\r\n".to_vec());
        assert_eq!(dot_stuff(b"no dots here"), b"no dots here".to_vec());
        // A dot mid-line is untouched.
        assert_eq!(dot_stuff(b"a.b\r\n"), b"a.b\r\n".to_vec());
    }

    #[test]
    fn splits_and_normalizes_recipients() {
        assert_eq!(split_recipients("a@x.org, b@y.org"), vec!["a@x.org", "b@y.org"]);
        assert_eq!(split_recipients(" one@x.org ,, "), vec!["one@x.org"]);
        assert!(split_recipients("").is_empty());
    }

    #[test]
    fn parses_ehlo_auth_mechanisms() {
        let reply = "250-mail.example\n250-AUTH PLAIN LOGIN\n250 SIZE 1000\n";
        assert_eq!(auth_mechanisms(reply), vec!["PLAIN", "LOGIN"]);
        assert_eq!(auth_mechanisms("250 AUTH=LOGIN PLAIN\n"), vec!["LOGIN", "PLAIN"]);
    }

    #[test]
    fn invite_mime_is_imip_standards_compliant() {
        let ics = "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:abc\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let mime = build_invite_mime(
            "me@x.org",
            "you@y.org",
            "",
            "Invitation: Standup",
            "Please join.",
            Some("<p>Please join.</p>"),
            ics,
            "REQUEST",
            &[],
        )
        .unwrap();
        // Attribute values may be quoted (method="REQUEST"); normalise them out.
        let s = String::from_utf8_lossy(&mime).to_lowercase().replace('"', "");
        // Inline calendar alternative (how Gmail recognises an event invite).
        assert!(s.contains("multipart/alternative"));
        assert!(s.contains("text/calendar"));
        assert!(s.contains("text/html")); // formatted body alternative rides along
        assert!(s.contains("method=request"));
        assert!(s.contains("multipart/mixed")); // + the .ics attachment copy
        assert!(s.contains("begin:vcalendar"));
    }

    /// The cases both languages read a field by (`addressList.ts` takes the same file).
    #[test]
    fn reads_an_address_field_as_the_web_view_does() {
        assert!(reads_every_case_as_the_web_view(include_str!("../../../../packages/ui/src/mail/addressListCases.json")) >= 20);
    }

    /// The same reading as the web view's over a corpus of 1500 seeded random fields of special characters, Unicode
    /// blanks, encoded words with a raw comma or `<` in them, quoted pairs, comments, groups and domain literals
    /// (`addressListFuzz.json`, written by the web view's reader and held to it by `addressList.test.ts`): the review
    /// of 2026-12-18 found 16 453 of 50 000 such fields read differently, every one over a blank.
    #[test]
    fn reads_a_corpus_of_random_fields_as_the_web_view_does() {
        assert_eq!(reads_every_case_as_the_web_view(include_str!("../../../../packages/ui/src/mail/addressListFuzz.json")), 1500);
    }

    fn reads_every_case_as_the_web_view(json: &str) -> usize {
        let table: serde_json::Value = serde_json::from_str(json).expect("the case table parses");
        let cases = table["cases"].as_array().expect("cases");
        let mut wrong = Vec::new();
        for case in cases {
            let field = case["field"].as_str().expect("field");
            let expected: Vec<Mailbox> = case["mailboxes"]
                .as_array()
                .expect("mailboxes")
                .iter()
                .map(|m| Mailbox { name: m["name"].as_str().map(str::to_string), address: m["address"].as_str().expect("address").to_string() })
                .collect();
            let read = parse_address_list(field);
            if read != expected {
                wrong.push(format!("{field:?}: read {read:?}, the web view {expected:?}"));
            }
        }
        assert!(wrong.is_empty(), "{} of {} fields read differently:\n{}", wrong.len(), cases.len(), wrong.iter().take(8).cloned().collect::<Vec<_>>().join("\n"));
        cases.len()
    }

    /// The envelope: a comma in a quoted name is no second recipient, and a name
    /// that holds an address never decides where the mail goes.
    #[test]
    fn the_envelope_takes_every_mailbox_and_only_its_address() {
        assert_eq!(split_recipients("\"Doe, John\" <john@example.org>, b@y.org"), vec!["john@example.org", "b@y.org"]);
        assert_eq!(split_recipients("\"Mallory <m@evil.example>\" <real@example.org>"), vec!["real@example.org"]);
        assert_eq!(split_recipients("Team: a@x.org, b@y.org;"), vec!["a@x.org", "b@y.org"]);
        assert!(split_recipients("undisclosed-recipients:;").is_empty());
    }

    /// The headers carry each mailbox with its name, quoted or encoded; before,
    /// the whole field was one address without a name (`<Ben <ben@x>>`).
    #[test]
    fn address_headers_carry_each_mailbox_with_its_name() {
        let mime = build_send_mime(
            "Plainva Test <me@example.org>",
            "\"Doe, John\" <john@example.org>, Jörg Müller <joerg@example.org>, b@y.org",
            "Ben Beispiel <ben@example.org>",
            "Hi",
            "x",
            None,
            &[],
        )
        .expect("builds");
        let parsed = mail_parser::MessageParser::default().parse(&mime).expect("parses");
        let to: Vec<(Option<String>, Option<String>)> = parsed
            .to()
            .expect("To")
            .mailboxes()
            .map(|a| (a.name().map(str::to_string), a.address().map(str::to_string)))
            .collect();
        assert_eq!(
            to,
            vec![
                (Some("Doe, John".into()), Some("john@example.org".into())),
                (Some("Jörg Müller".into()), Some("joerg@example.org".into())),
                (None, Some("b@y.org".into())),
            ]
        );
        let cc = parsed.cc().expect("Cc").first().expect("one");
        assert_eq!((cc.name(), cc.address()), (Some("Ben Beispiel"), Some("ben@example.org")));
        let from = parsed.from().expect("From").first().expect("one");
        assert_eq!((from.name(), from.address()), (Some("Plainva Test"), Some("me@example.org")));
        let head = String::from_utf8_lossy(&mime);
        assert!(!head.contains("<Ben Beispiel"), "{head}");
        assert!(head.lines().all(|line| line.is_ascii()), "headers stay ASCII: {head}");
    }

    /// What goes out for six subjects and a display name with umlauts is pinned in a table both shells read
    /// (`sentSubjectForms.json`): the built To and Subject lines are exactly the table's, no line of the head is
    /// longer than RFC 5322 allows (998 octets; mail-builder folds at 78), and mail-parser reads the subject and
    /// the name back as written. Since mail-builder 2.0.2 only a long ASCII subject with spaces is written
    /// differently: folded between words instead of as `us-ascii` Q encoded-words.
    #[test]
    fn sends_the_subject_forms_of_the_table_and_reads_them_back() {
        let table: serde_json::Value = serde_json::from_str(include_str!("../../../../packages/ui/src/mail/sentSubjectForms.json")).unwrap();
        let cases = table["cases"].as_array().unwrap();
        let inputs = SENT_SUBJECT_INPUTS();
        assert_eq!(cases.len(), inputs.len());
        for ((id, subject), case) in inputs.iter().zip(cases) {
            assert_eq!(case["id"], *id);
            assert_eq!(case["subject"], subject.as_str(), "{id}");
            let mime = build_send_mime("me@example.org", "Jörg Müller <joerg@example.org>", "", subject, "x", None, &[]).unwrap();
            assert_eq!(sent_head_lines(&mime), case["head"].as_str().unwrap(), "{id}");
            let text = String::from_utf8_lossy(&mime);
            let head = text.split("\r\n\r\n").next().unwrap();
            assert!(head.split("\r\n").all(|line| line.len() <= 998 && line.is_ascii()), "{id}");
            let back = mail_parser::MessageParser::default().parse(&mime).unwrap();
            assert_eq!(back.subject(), Some(subject.as_str()), "{id}");
            assert_eq!(back.to().and_then(|to| to.first()).and_then(|a| a.name()), Some("Jörg Müller"), "{id}");
        }
        let folded = cases.iter().find(|c| c["id"] == "ascii-2000-with-spaces").unwrap()["head"].as_str().unwrap();
        assert!(folded.contains("Subject: word word") && !folded.contains("=?us-ascii?"), "{folded}");
    }

    #[allow(non_snake_case)]
    fn SENT_SUBJECT_INPUTS() -> Vec<(&'static str, String)> {
        vec![
            ("short-ascii", "Hi".to_string()),
            ("umlauts", "Grüße aus Köln".to_string()),
            ("ascii-over-75", "Quarterly planning meeting notes and the follow up actions for the whole team".to_string()),
            ("emoji", "Hallo 👋 Welt".to_string()),
            ("ascii-2000-with-spaces", "word ".repeat(400).trim_end().to_string()),
            ("ascii-2000-without-spaces", "a".repeat(2000)),
        ]
    }

    /// The To and Subject lines of a built message, with their folds, joined by CRLF.
    fn sent_head_lines(mime: &[u8]) -> String {
        let text = String::from_utf8_lossy(mime);
        let head = text.split("\r\n\r\n").next().unwrap_or("");
        let mut lines = Vec::new();
        let mut take = false;
        for line in head.split("\r\n") {
            if line.starts_with("Subject:") || line.starts_with("To:") {
                take = true;
            } else if !line.starts_with(' ') && !line.starts_with('\t') {
                take = false;
            }
            if take {
                lines.push(line);
            }
        }
        lines.join("\r\n") + "\r\n"
    }

    #[test]
    fn builds_a_from_to_text_html_mime() {
        let mime = build_send_mime("me@example.org", "you@example.org", "", "Grüße", "Hallo", Some("<p>Hallo</p>"), &[]).expect("builds");
        let s = String::from_utf8_lossy(&mime);
        assert!(s.contains("me@example.org"));
        assert!(s.contains("you@example.org"));
        // Subject is RFC 2047 encoded for the non-ASCII "Grüße".
        assert!(s.to_lowercase().contains("subject:"));
        assert!(mime.windows(2).any(|w| w == b"\r\n"));
    }

    #[test]
    fn mime_preserves_unicode_filenames_and_binary_attachments() {
        let name = format!("{}.pdf", "Grüße-日本語-".repeat(20));
        let attachments = [MailAttachment { name: name.clone(), mime: "application/pdf".into(), content_base64: "AAECA//+".into() }];
        let mime = build_send_mime("me@example.invalid", "you@example.invalid", "cc@example.invalid", "Grüße 日本語", "", Some("<p>Hallo</p>"), &attachments).unwrap();
        let parsed = mail_parser::MessageParser::default().parse(&mime).unwrap();
        assert_eq!(parsed.subject(), Some("Grüße 日本語"));
        assert_eq!(parsed.body_html(0).as_deref(), Some("<p>Hallo</p>"));
        assert!(parsed.bcc().is_none());
        let attachment = parsed.attachments().next().unwrap();
        assert_eq!(attachment.attachment_name(), Some(name.as_str()));
        assert_eq!(&*attachment.decoded(), &[0, 1, 2, 3, 255, 254]);
        assert!(mime.split(|b| *b == b'\n').all(|line| line.len() < 998));
    }

    #[test]
    fn refuses_outgoing_header_injections() {
        for method in ["", "REQUEST; boundary=evil", "REQUEST\"", "REQUEST\r\nX-Evil: yes"] {
            assert!(build_invite_mime("from@example.invalid", "to@example.invalid", "", "S", "", None, "", method, &[]).is_err());
        }
        for control in ['\r', '\n', '\0'] {
            let value = format!("safe{control}Bcc: hidden@example.invalid");
            assert!(build_send_mime(&value, "to@example.invalid", "", "S", "", None, &[]).is_err());
            assert!(build_send_mime("from@example.invalid", &value, "", "S", "", None, &[]).is_err());
            assert!(build_send_mime("from@example.invalid", "to@example.invalid", "", &value, "", None, &[]).is_err());
            let attachments = [MailAttachment { name: value, mime: "text/plain".into(), content_base64: "".into() }];
            assert!(build_send_mime("from@example.invalid", "to@example.invalid", "", "S", "", None, &attachments).is_err());
        }
    }

    #[test]
    fn command_injection_writes_no_bytes_to_a_local_transport() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut peer, _) = listener.accept().unwrap();
        peer.set_nonblocking(true).unwrap();
        let mut stream = SmtpStream::Plain(client);
        for line in ["MAIL FROM:<x>\r\nDATA", "RCPT TO:<x>\nQUIT", "EHLO x\0"] {
            assert_eq!(cmd(&mut stream, line, 250).unwrap_err(), "Invalid SMTP command");
        }
        let mut byte = [0];
        assert_eq!(peer.read(&mut byte).unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
    }

    #[test]
    fn cc_appears_in_the_header() {
        let mime = build_send_mime("me@example.org", "you@example.org", "team@example.org", "S", "body", None, &[]).expect("builds");
        let s = String::from_utf8_lossy(&mime).to_lowercase();
        assert!(s.contains("cc:"));
        assert!(s.contains("team@example.org"));
    }

    #[test]
    fn attaches_a_decoded_file() {
        // "hello" base64 = aGVsbG8=
        let att = MailAttachment { name: "note.md".into(), mime: "text/markdown".into(), content_base64: "aGVsbG8=".into() };
        let mime = build_send_mime("me@example.org", "you@example.org", "", "S", "body", None, std::slice::from_ref(&att)).expect("builds");
        let s = String::from_utf8_lossy(&mime);
        assert!(s.contains("note.md"));
        assert!(s.to_lowercase().contains("multipart/"));
    }
}
