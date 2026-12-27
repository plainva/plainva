//! IMAP mail capture (PIM stage 5) + a few explicit mailbox actions (mail-
//! client E4).
//!
//! Design constraints:
//! - Reads are non-mutating: `EXAMINE` instead of `SELECT` and `BODY.PEEK[…]`
//!   fetches (never sets `\Seen`). Explicit write commands are the only paths
//!   that `SELECT` a mailbox. Normal deletion moves to Trash; permanent delete
//!   is a separate, confirmed frontend action scoped to the Trash folder.
//! - No credential state in Rust: every command receives host/port/user/pass
//!   from the frontend (which reads the OS keychain). Connections themselves are
//!   pooled since findings round P7.2 — at most one idle session per account,
//!   handed out again only after a `NOOP` still gets a reply, retired on any
//!   error, and released explicitly on account switch (`mail_release_sessions`).
//!   The policy lives in `mail_pool`; IDLE push is still not implemented.
//! - Blocking `imap` client inside `spawn_blocking` (the async runtime and
//!   the UI stay free) — the same pattern as the OAuth loopback fix.
//! - TLS via rustls over a plain `TcpStream` (OpenSSL-free cross-platform).
//! - Parsing via `mail-parser` (RFC 2047 headers, multipart, attachments).

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MailboxInfo {
    pub name: String,
    /// The server-stated hierarchy delimiter of this mailbox (LIST reply), so
    /// the UI splits nested names at the real separator instead of guessing
    /// "/" or "." (which mangles names like "mailbox.org Rechnungen").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delimiter: Option<String>,
    /// The role the SERVER states through an RFC 6154 special-use attribute
    /// (`\Junk`, `\Trash`, `\Sent`, `\Drafts`, `\Archive`). Absent when the
    /// server states none; the UI then guesses from the name. Gmail marks its
    /// spam folder `\Junk` whatever language the account shows it in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<&'static str>,
}

/// The special-use role among a mailbox's LIST attributes, if the server states
/// one. Mirrors `specialUseRole` in the shared mail code (the phone's socket
/// client). `\All`, `\Flagged` and `\Important` are views, not places to file
/// mail, and state no role. Pure.
fn special_use_role<'a>(attributes: impl IntoIterator<Item = &'a str>) -> Option<&'static str> {
    for raw in attributes {
        let Some(flag) = raw.trim().strip_prefix('\\') else {
            continue;
        };
        match flag.to_ascii_lowercase().as_str() {
            "junk" | "spam" => return Some("junk"),
            "trash" => return Some("trash"),
            "sent" => return Some("sent"),
            "drafts" => return Some("drafts"),
            "archive" => return Some("archive"),
            "inbox" => return Some("inbox"),
            _ => {}
        }
    }
    None
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MailEnvelope {
    pub uid: u32,
    pub uid_validity: Option<u32>,
    pub has_attachments: Option<bool>,
    pub subject: String,
    pub from: String,
    /// Unix ms of the INTERNALDATE (arrival), 0 when unknown.
    pub date_ts: i64,
    pub seen: bool,
    pub flagged: bool,
    /// Thread identity (findings P9.1), taken along in the SAME header FETCH —
    /// no extra roundtrip, same trick as the list preview. Passed on as the
    /// server wrote them: the shared TypeScript side owns the one normaliser
    /// both platforms use, so there is no second parser here to drift from it.
    /// `references` is space-joined, which is the header's own form.
    pub message_id: Option<String>,
    pub in_reply_to: Option<String>,
    pub references: Option<String>,
    /// What the list's opening words are read from (Sammelplan § 3.78 Nr. 11):
    /// the message's CONTENT-TYPE and CONTENT-TRANSFER-ENCODING header lines
    /// and the first bytes of its body, each base64 — taken along in the same
    /// FETCH, as the phone's client does. They are not read here: the shared
    /// TypeScript side (`openingLine` in mailClient.ts) reads them with the
    /// phone's own reader, so the line is one line on both shells.
    pub opening_head: Option<String>,
    pub opening_body: Option<String>,
    /// The SUBJECT, FROM, TO and REPLY-TO header lines as the server sent them, base64
    /// (`shown_head_lines`): what `subject` and `from` are read from on the
    /// shared side, with the phone's reader. `subject` and `from` stay as
    /// mail-parser read them, for a caller that has nothing else.
    pub head_lines: Option<String>,
}

/// Body bytes taken along per message for the opening line — the phone's
/// `PREVIEW_BYTES` (net/imap.ts).
const OPENING_BYTES: u32 = 1024;

/// What every list of envelopes asks the server for: flags, structure, arrival,
/// the header fields an envelope and its opening line read, and the body's
/// first bytes. One string for the three lists, so none asks for less.
fn envelope_fetch_items() -> String {
    format!(
        "(UID FLAGS BODYSTRUCTURE INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.{OPENING_BYTES}>)"
    )
}

/// The header lines of a fetched header block that say how its body is
/// written: CONTENT-TYPE and CONTENT-TRANSFER-ENCODING, with their folded
/// continuation lines, as the server sent them. Pure over the bytes.
fn body_form_lines(header_bytes: &[u8]) -> Vec<u8> {
    crate::header_lines::named_header_lines(header_bytes, &["content-type", "content-transfer-encoding"])
}

/// The header lines of the fields an envelope or a message shows of its head
/// — SUBJECT, FROM and TO —, and REPLY-TO, where a reply goes, with their
/// folded continuation lines, as the server sent them, never cut. Pure over
/// the bytes.
///
/// They are not read here: the shared TypeScript side reads them with the
/// phone's own reader (`decodeWords`, `headerAddresses` in `net/mime.ts`, see
/// `headLines` in `mailClient.ts`). mail-parser leaves an encoded word it
/// cannot read as it was written — one with a character in its base64 that is
/// no base64, a hyphen too —, and the subject or a name then showed its
/// encoded form on the desktop while the phone read it (Fehlerliste 0.9.0 C7).
/// One reader for both shells, so they cannot differ again.
///
/// Which lines they are is the rule of both shells (`named_header_lines` in
/// `header_lines.rs`, mail-kopf-feldname): a line the rule takes for no field
/// but some reading does is handed on behind a carriage return, so the web
/// view counts it and finds the field uncertain, and the lines after an end
/// that is not a clean empty line likewise; nothing after a clean end.
fn shown_head_lines(header_bytes: &[u8]) -> Vec<u8> {
    crate::header_lines::named_header_lines(header_bytes, &["subject", "from", "to", "reply-to"])
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MailEnvelopePage {
    pub total: u32,
    /// Number of unread (\Unseen) messages in the mailbox — the folder badge
    /// and status bar show this, not the total.
    pub unseen: u32,
    pub messages: Vec<MailEnvelope>,
    /// Proven: no message lies below the ones returned (the page reached
    /// sequence 1, or the UIDs searched below it were no more than asked for).
    /// A short page alone proves nothing: `UID FETCH` leaves out a message
    /// expunged since the search. The TypeScript transport says the same
    /// (`RawImapEnvelopePage.ended`, review `mail-abruf-nachzug-2-1`, H2).
    pub ended: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MailAttachmentInfo {
    pub index: usize,
    pub name: String,
    pub mime: String,
    pub size: usize,
}

/// One attachment's bytes, as `mail_fetch_attachments` hands them out. `index`
/// is the one `MailAttachmentInfo` carried, so the caller can match an answer
/// to the file it asked for.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FetchedAttachment {
    pub index: usize,
    pub content_base64: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MailMessage {
    pub uid: u32,
    pub subject: String,
    pub from: String,
    pub to: String,
    pub date_ts: i64,
    pub text: Option<String>,
    pub html: Option<String>,
    pub attachments: Vec<MailAttachmentInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uid_validity: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_message_id: Option<String>,
    /// RFC 2369 `List-Unsubscribe`, verbatim — the reader is offered what the
    /// SENDER declared, never a route guessed from the body (S23).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub list_unsubscribe: Option<String>,
    /// RFC 8058 `List-Unsubscribe-Post`. Without it an https route is a page to
    /// open, not a POST to perform.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub list_unsubscribe_post: Option<String>,
    /// The SUBJECT, FROM, TO and REPLY-TO header lines as sent, base64, as on an
    /// envelope (`shown_head_lines`).
    pub head_lines: String,
    /// The message was not read in full: mail-parser stopped at one of its header limits (1.0.6: a header block over
    /// 1 MiB, more than 65 536 fields or 262 144 values in the message) and skipped the fields past it, in some part
    /// or in the lines `head_fields` reads (`PartFlags::HEADER_LIMIT`). Then fields past the limit show empty, never
    /// with a value put in their place, files whose part lost its head are missing, and a text whose
    /// Content-Transfer-Encoding came before the limit and its Content-Type after it is decoded wrong; sender,
    /// recipients and subject the surface reads again from `head_lines`. The reader says so. Only the header limits
    /// count, not the limit on parts (`LIMIT_REACHED`, review mail-kopf-grenzen-1, F8). The limits stay on: they
    /// bound the memory a message costs. The phone reads the whole head and never sets this
    /// (parity catalog `mail-header-limits`; review sec-0-9-11-1, F1).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub head_limit: bool,
}

/// A rustls stream over a plain TCP socket (the same OpenSSL-free stack the
/// SMTP client uses). The imap `Session` is generic over this concrete type.
type TlsStream = rustls::StreamOwned<rustls::ClientConnection, TcpStream>;
type ImapSession = imap::Session<TlsStream>;

#[derive(serde::Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MailAuth { Password, Xoauth2 }

fn credential_fingerprint_input(pass: &str, auth: Option<MailAuth>) -> String {
    if auth == Some(MailAuth::Xoauth2) { format!("xoauth2:{pass}") } else { pass.to_string() }
}

pub(crate) fn oauth_payload(user: &str, token: &str) -> Result<String, String> {
    if user.is_empty() || token.is_empty() || user.chars().chain(token.chars()).any(|c| c.is_ascii_control()) {
        return Err("Invalid OAuth mail credentials".into());
    }
    Ok(format!("user={user}\x01auth=Bearer {token}\x01\x01"))
}

struct Xoauth2 { payload: String, sent: std::cell::Cell<bool> }
impl imap::Authenticator for Xoauth2 {
    type Response = String;
    fn process(&self, challenge: &[u8]) -> String {
        // A JSON error challenge gets the required empty SASL response.
        if !self.sent.replace(true) && challenge.is_empty() { self.payload.clone() } else { String::new() }
    }
}

fn login_client(client: imap::Client<TlsStream>, user: &str, pass: &str, auth: Option<MailAuth>) -> Result<ImapSession, String> {
    if auth == Some(MailAuth::Xoauth2) {
        let response = Xoauth2 { payload: oauth_payload(user, pass)?, sent: std::cell::Cell::new(false) };
        client.authenticate("XOAUTH2", &response).map_err(|(e, _)| xoauth2_refusal(e))
    } else { client.login(user, pass).map_err(|(e, _)| format!("login failed: {e}")) }
}

/// The verdict on a failed AUTHENTICATE XOAUTH2 (finding 2026-12-18). Only a
/// tagged NO that does not say "later" is the server refusing the sign-in;
/// before, every failure was — a dropped connection, a timeout, Gmail's "too
/// many simultaneous connections" — and each read as "sign in again".
/// `MAIL_AUTH_UNAVAILABLE` is the shared code of the core's sign-in verdict
/// (`signInVerdict.ts`); the phone's TypeScript transport writes the same.
pub(crate) fn xoauth2_refusal(error: imap::error::Error) -> String {
    match error {
        imap::error::Error::No(text) if !says_later(&text) => "MAIL_OAUTH_REJECTED".to_string(),
        imap::error::Error::No(_) | imap::error::Error::Bad(_) => "MAIL_AUTH_UNAVAILABLE".to_string(),
        other => format!("mail connection lost during authentication: {other}"),
    }
}

/// A server's words for "not now": the response code (`[UNAVAILABLE]`,
/// `[LIMIT]`) is parsed away by the imap crate, the text is what remains.
pub(crate) fn says_later(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    ["too many", "try again", "temporar", "unavailable", "later", "busy", "limit"].iter().any(|word| text.contains(word))
}

#[cfg(test)]
mod xoauth2_refusal_tests {
    use super::*;

    #[test]
    fn only_a_plain_no_is_a_refused_sign_in() {
        assert_eq!(xoauth2_refusal(imap::error::Error::No("Invalid credentials (Failure)".into())), "MAIL_OAUTH_REJECTED");
        for later in ["Too many simultaneous connections. (Failure)", "Temporary authentication failure", "Service unavailable, try again later"] {
            assert_eq!(xoauth2_refusal(imap::error::Error::No(later.into())), "MAIL_AUTH_UNAVAILABLE", "{later}");
        }
        assert_eq!(xoauth2_refusal(imap::error::Error::Bad("Invalid SASL argument".into())), "MAIL_AUTH_UNAVAILABLE");
    }

    #[test]
    fn a_lost_connection_is_no_refusal() {
        for error in [
            imap::error::Error::Io(std::io::Error::new(std::io::ErrorKind::TimedOut, "timed out")),
            imap::error::Error::Io(std::io::Error::new(std::io::ErrorKind::ConnectionReset, "connection reset by peer")),
            imap::error::Error::ConnectionLost,
        ] {
            let said = xoauth2_refusal(error);
            assert!(said.starts_with("mail connection lost during authentication"), "{said}");
            assert_ne!(said, "MAIL_OAUTH_REJECTED");
        }
    }
}

/// True for a loopback host (localhost / 127.0.0.0/8 / ::1). A TLS connection
/// that never leaves the machine cannot be intercepted, so we accept a
/// self-signed certificate there — which is exactly what the Proton Mail
/// Bridge (127.0.0.1) presents. Every non-loopback host keeps full webpki
/// chain verification. Pure.
pub(crate) fn is_loopback_host(host: &str) -> bool {
    let h = host.trim().trim_matches(|c| c == '[' || c == ']');
    if h.eq_ignore_ascii_case("localhost") {
        return true;
    }
    match h.parse::<std::net::IpAddr>() {
        Ok(ip) => ip.is_loopback(),
        Err(_) => false,
    }
}

/// rustls verifier that accepts any certificate — used ONLY for loopback
/// hosts (see `is_loopback_host`), never on a network connection.
#[derive(Debug)]
struct AcceptLoopbackCert;

impl rustls::client::danger::ServerCertVerifier for AcceptLoopbackCert {
    fn verify_server_cert(
        &self,
        _end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    // The schemes of the transports' own provider (`tls_provider`).
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        tls_provider().signature_verification_algorithms.supported_schemes()
    }
}

/// TLS config: full webpki chain verification for real hosts, the accept-any
/// verifier for loopback (Proton Bridge and other local relays present a
/// self-signed cert that a network attacker could never substitute).
pub(crate) fn tls_config_for(host: &str) -> rustls::ClientConfig {
    let builder = rustls::ClientConfig::builder_with_provider(tls_provider())
        .with_safe_default_protocol_versions()
        .expect("ring supports rustls' default protocol versions");
    if is_loopback_host(host) {
        builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(AcceptLoopbackCert))
            .with_no_client_auth()
    } else {
        let roots = rustls::RootCertStore {
            roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
        };
        builder.with_root_certificates(roots).with_no_client_auth()
    }
}

/// The crypto provider of the mail transports, named instead of taken from the
/// process default: rustls 0.23.49 deprecates `ClientConfig::builder()`, which
/// resolved the process default and, with no default installed, installed the
/// one provider built from the crate features: ring. This is that provider, so
/// the configs are the ones `builder()` made (same suites, key exchange groups
/// and protocol versions).
///
/// rustls 0.23.48 deprecates the ring provider because ring has no
/// post-quantum key exchange. ring stays the one provider this crate builds
/// (Cargo.toml: `features = ["ring", ...]`, no C toolchain for aws-lc).
/// Moving to a provider with post-quantum key exchange is a decision of its
/// own; until then the call is kept, on purpose.
#[expect(deprecated, reason = "ring is the crate's chosen rustls provider; see the comment above")]
fn tls_provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// Wraps a connected TCP socket in a rustls stream. For a loopback IP (Proton
/// Bridge) rustls still needs a valid ServerName — an IP maps to
/// `ServerName::IpAddress`, which our accept-any verifier does not inspect.
fn wrap_tls(host: &str, tcp: TcpStream) -> Result<TlsStream, String> {
    let server_name = rustls::pki_types::ServerName::try_from(host.to_string())
        .map_err(|e| format!("invalid server name: {e}"))?;
    let conn = rustls::ClientConnection::new(Arc::new(tls_config_for(host)), server_name)
        .map_err(|e| format!("tls setup failed: {e}"))?;
    Ok(rustls::StreamOwned::new(conn, tcp))
}

fn connect_tcp(host: &str, port: u16) -> Result<TcpStream, String> {
    let tcp = TcpStream::connect((host, port)).map_err(|e| format!("connect failed: {e}"))?;
    tcp.set_read_timeout(Some(Duration::from_secs(60)))
        .map_err(|e| format!("socket setup failed: {e}"))?;
    tcp.set_write_timeout(Some(Duration::from_secs(60)))
        .map_err(|e| format!("socket setup failed: {e}"))?;
    Ok(tcp)
}

/// Runs the STARTTLS handshake on a plain socket (ports 143 / 1143 / any
/// non-993): read the greeting, send STARTTLS, then upgrade the SAME socket to
/// TLS. Returns the TLS stream ready for `Client::new` + `login` (the greeting
/// was already consumed, so the caller must NOT call `read_greeting` again).
fn starttls_upgrade(host: &str, tcp: TcpStream) -> Result<TlsStream, String> {
    let mut reader = BufReader::new(tcp.try_clone().map_err(|e| format!("socket clone failed: {e}"))?);
    let mut writer = tcp;
    // Greeting: "* OK ..." (or "* PREAUTH", though a pre-auth server would not
    // need login — we still upgrade for confidentiality).
    let mut greeting = String::new();
    reader.read_line(&mut greeting).map_err(|e| format!("greeting failed: {e}"))?;
    if !greeting.starts_with("* OK") && !greeting.starts_with("* PREAUTH") {
        return Err(format!("unexpected greeting: {}", greeting.trim()));
    }
    writer
        .write_all(b"aTLS STARTTLS\r\n")
        .map_err(|e| format!("starttls write failed: {e}"))?;
    writer.flush().map_err(|e| format!("starttls flush failed: {e}"))?;
    // Read the tagged response, skipping any untagged lines.
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).map_err(|e| format!("starttls read failed: {e}"))?;
        if n == 0 {
            return Err("connection closed during STARTTLS".into());
        }
        if line.starts_with("aTLS ") {
            if !line.starts_with("aTLS OK") {
                return Err(format!("STARTTLS refused: {}", line.trim()));
            }
            break;
        }
    }
    // The next bytes on the wire are the TLS handshake.
    wrap_tls(host, writer)
}

/// The one idle session per account (findings round P7.2). Every command below
/// goes through `with_session`, so a burst of actions in one mailbox pays a
/// single TCP+TLS+LOGIN instead of one per action. The reuse policy — health
/// probe, error retires the session, idle expiry, exclusive while in use — lives
/// in `mail_pool` and is tested there without a server.
static POOL: std::sync::LazyLock<crate::mail_pool::SessionPool<ImapSession>> =
    std::sync::LazyLock::new(|| crate::mail_pool::SessionPool::new(crate::mail_pool::IDLE_TTL));

/// Runs `f` on a session for these credentials, reusing the pooled one when a
/// `NOOP` still gets a reply. `f` must leave the connection in a usable state;
/// anything it returns as an error retires the session.
fn with_session<T>(
    host: &str,
    port: u16,
    user: &str,
    pass: &str, auth: Option<MailAuth>,
    f: impl FnOnce(&mut ImapSession) -> Result<T, String>,
) -> Result<T, String> {
    POOL.with(
        &crate::mail_pool::session_key(host, port, user, &credential_fingerprint_input(pass, auth)),
        || open_session(host, port, user, pass, auth),
        // The cheapest possible round trip: if the server closed the connection
        // while it sat idle, this is where we find out — not mid-FETCH.
        |session| session.noop().is_ok(),
        |mut session| {
            let _ = session.logout();
        },
        f,
    )
}

/// What one action does to one message once its epoch holds.
enum OneWrite<'a> {
    Seen(bool),
    Flagged(bool),
    Junk(bool),
    Move(&'a str),
}

/// One writing action on one message (plan `mail-einzelaktion-epoche`):
/// `mailbox` selected read-write, its epoch checked against `uid_validity`,
/// the epoch the caller's UID was read under, and only then the UID command;
/// all in the same session, so no renumbering by another client can fall
/// between the check and the action. A mismatch is `MAIL_MAILBOX_CHANGED`
/// and sends nothing further.
fn write_one<T: std::io::Read + std::io::Write>(
    session: &mut imap::Session<T>,
    mailbox: &str,
    uid_validity: u32,
    uid: u32,
    action: OneWrite<'_>,
) -> Result<(), String> {
    let selected = session.select(mailbox).map_err(|e| format!("select failed: {e}"))?;
    same_epoch(uid_validity, selected.uid_validity)?;
    match action {
        OneWrite::Seen(seen) => {
            let op = if seen { "+FLAGS (\\Seen)" } else { "-FLAGS (\\Seen)" };
            session.uid_store(uid.to_string(), op).map_err(|e| format!("store failed: {e}"))?;
        }
        OneWrite::Flagged(flagged) => {
            let op = if flagged { "+FLAGS (\\Flagged)" } else { "-FLAGS (\\Flagged)" };
            session.uid_store(uid.to_string(), op).map_err(|e| format!("store failed: {e}"))?;
        }
        OneWrite::Junk(junk) => {
            let (add, remove) = if junk { ("$Junk", "$NotJunk") } else { ("$NotJunk", "$Junk") };
            session
                .uid_store(uid.to_string(), format!("+FLAGS ({add})"))
                .map_err(|e| format!("store failed: {e}"))?;
            // Clearing the opposite keyword may fail on its own; the message is
            // already marked correctly, so that is not worth failing over.
            let _ = session.uid_store(uid.to_string(), format!("-FLAGS ({remove})"));
        }
        OneWrite::Move(target) => {
            if !session.capabilities().map_err(|_| "Could not read mailbox capabilities")?.has_str("MOVE") {
                return Err("MAIL_BULK_UNSUPPORTED".into());
            }
            session.uid_mv(uid.to_string(), target).map_err(|e| format!("move failed: {e}"))?;
        }
    }
    Ok(())
}

/// One message's bytes, read-only (`EXAMINE`), at the epoch `uid_validity`
/// its UID was read under: checked before the UID FETCH, in the same session.
/// Returns the bytes and the epoch they were read at.
fn read_one<T: std::io::Read + std::io::Write>(
    session: &mut imap::Session<T>,
    mailbox: &str,
    uid_validity: u32,
    uid: u32,
) -> Result<(Vec<u8>, Option<u32>), String> {
    let selected = session.examine(mailbox).map_err(|e| format!("examine failed: {e}"))?;
    same_epoch(uid_validity, selected.uid_validity)?;
    Ok((fetch_raw(session, uid)?, selected.uid_validity))
}

/// The epoch a server names for a mailbox, `0` where it names none: RFC 3501
/// never uses 0, so `0` stands for "the server names none" on both shells
/// (`epochOf` in `packages/ui/src/mail/net/imap.ts`).
fn epoch_of(named: Option<u32>) -> u32 {
    named.unwrap_or(0)
}

/// A UID names a message only within the epoch it was read under: once the
/// server has renumbered the mailbox the same number is another message.
fn same_epoch(expected: u32, named: Option<u32>) -> Result<(), String> {
    if epoch_of(named) == expected { Ok(()) } else { Err(MAILBOX_CHANGED.to_string()) }
}

/// Releases pooled sessions: one account when `user` is given (the user switched
/// mailboxes), all of them otherwise (vault close, app exit). A logged-in session
/// must not outlive its reason to exist, so the frontend calls this instead of
/// waiting for the idle timeout.
#[tauri::command]
pub async fn mail_release_sessions(user: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let released = match user.as_deref() {
            Some(user) => POOL.drain_account(&crate::mail_pool::account_marker(user)),
            None => POOL.drain_all(),
        };
        for mut session in released {
            let _ = session.logout();
        }
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))
}

fn open_session(host: &str, port: u16, user: &str, pass: &str, auth: Option<MailAuth>) -> Result<ImapSession, String> {
    let tcp = connect_tcp(host, port)?;
    // 993 = implicit TLS (greeting arrives encrypted); everything else does an
    // explicit STARTTLS upgrade on the plain socket (RFC 3501 §6.2.1). This is
    // what a local Proton Mail Bridge (127.0.0.1:1143) needs.
    if port == 993 {
        let tls = wrap_tls(host, tcp)?;
        // Client::new performs no handshake chatter of its own — the server
        // greeting stays in the buffer and read_greeting consumes it before the
        // first command (the connect() helper is native-tls-bound, which the
        // project deliberately avoids).
        let mut client = imap::Client::new(tls);
        client
            .read_greeting()
            .map_err(|e| format!("greeting failed: {e}"))?;
        login_client(client, user, pass, auth)
    } else {
        let tls = starttls_upgrade(host, tcp)?;
        // The greeting was consumed on the plain socket before STARTTLS, so we
        // go straight to LOGIN (login consumes the client).
        login_client(imap::Client::new(tls), user, pass, auth)
    }
}

fn header_text(msg: &mail_parser::Message, name: mail_parser::HeaderName<'_>) -> String {
    msg.headers()
        .value(name)
        .and_then(|v| v.as_text())
        .unwrap_or_default()
        .to_string()
}

/// A header's value as the sender wrote it, by name: the first field of that
/// name, unfolded, without the blanks around it.
///
/// The list headers carry a URI list, not an address list, so the value is
/// forwarded verbatim and parsed in the shared TypeScript core, where exactly
/// one implementation decides what a route is (`parseUnsubscribe`). The parser
/// reads `List-Unsubscribe` as an address list, and its text form is none:
/// asked for text, the unsubscribe way never reached the desktop's reader
/// (finding 2026-10-29). The raw bytes are what the phone's reader forwards
/// too — a fold is one blank, as there (`parseHeaders` in `net/mime.ts`).
fn raw_header(msg: &mail_parser::Message, name: &str) -> Option<String> {
    let header = msg.headers().all(name).next()?;
    let written = String::from_utf8_lossy(header.raw_value());
    let mut unfolded = String::with_capacity(written.len());
    for (at, line) in written.split('\n').enumerate() {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if at > 0 {
            unfolded.push(' ');
        }
        unfolded.push_str(line.trim_start_matches([' ', '\t']));
    }
    let value = unfolded.trim();
    (!value.is_empty()).then(|| value.to_string())
}

/// First id of a message-id header (In-Reply-To normally carries exactly one).
/// `as_text` would answer with the LAST entry of a list, which for a parent
/// reference is the wrong end of the chain.
fn first_message_id(msg: &mail_parser::Message, name: mail_parser::HeaderName<'_>) -> Option<String> {
    let list = msg.headers().value(name).and_then(|v| v.as_text_list())?;
    list.first().map(str::to_string).filter(|s| !s.is_empty())
}

/// All ids of a References header, space-joined — the header's own form.
fn message_id_list(msg: &mail_parser::Message, name: mail_parser::HeaderName<'_>) -> Option<String> {
    let list = msg.headers().value(name).and_then(|v| v.as_text_list())?;
    let joined = list
        .iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    (!joined.is_empty()).then_some(joined)
}

/// An address header as the reader shows it: the mailboxes the parser reads, where it reads every one of them;
/// where it reads none though the header has words (`undisclosed-recipients:;`, a mailbox it cannot read) or only
/// some (`a@x.example, <b\x01@y.example>`), the whole header as written with its encoded words decoded — what the
/// phone shows for the same header (`headerAddresses` in `net/mime.ts`). Never half: a mailbox never disappears
/// from the screen without a word, and the assistant reads the same text. Empty only where the header is missing
/// or blank (then the surfaces show `mail.unknownSender` for a sender).
fn shown_addresses(msg: &mail_parser::Message, name: mail_parser::HeaderName<'_>) -> String {
    let (read, whole) = address_reading(msg.headers().value(name.clone()).and_then(|h| h.as_address()));
    if whole && !read.trim().is_empty() {
        return read;
    }
    written_text(msg, name.as_str()).unwrap_or(read)
}

/// A header's value as written, unfolded and with its encoded words decoded as the subject's are: the same bytes
/// read as an unstructured field. `None` where the header is missing or blank.
fn written_text(msg: &mail_parser::Message, name: &str) -> Option<String> {
    let header = msg.headers().all(name).next()?;
    let mut field = b"Subject:".to_vec();
    field.extend_from_slice(header.raw_value());
    field.extend_from_slice(b"\r\n\r\n");
    let reread = mail_parser::MessageParser::default().parse_headers(&field)?;
    let text = reread.subject()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

#[cfg(test)]
fn address_text(addr: Option<mail_parser::AddressList>) -> String {
    address_reading(addr).0
}

/// The joined mailboxes, and whether the parser read every mailbox it found (none left without name and address).
fn address_reading(addr: Option<mail_parser::AddressList>) -> (String, bool) {
    let Some(addr) = addr else {
        return (String::new(), true);
    };
    let mut whole = true;
    let mut out: Vec<String> = Vec::new();
    for a in addr.mailboxes() {
        let name = a.name().unwrap_or_default();
        let email = a.address().unwrap_or_default();
        // A mailbox with neither (mail-parser 1.0.5 reads one whose address holds a control character so) is no
        // part of the joined text: no empty member and no hanging ", ".
        if name.is_empty() && email.is_empty() {
            whole = false;
            continue;
        }
        if name.is_empty() {
            out.push(email.to_string());
        } else if email.is_empty() {
            out.push(name.to_string());
        } else {
            out.push(format!("{name} <{email}>"));
        }
    }
    (out.join(", "), whole)
}

#[tauri::command]
pub async fn mail_check_login(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>) -> Result<Vec<MailboxInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            let names = session
                .list(None, Some("*"))
                .map_err(|e| format!("list failed: {e}"))?;
            let mut out: Vec<MailboxInfo> = names
                .iter()
                .filter(|n| {
                    !n.attributes()
                        .iter()
                        .any(|a| matches!(a, imap::types::NameAttribute::NoSelect))
                })
                .map(|n| MailboxInfo {
                    name: n.name().to_string(),
                    delimiter: n.delimiter().map(|d| d.to_string()),
                    role: special_use_role(n.attributes().iter().filter_map(|a| match a {
                        imap::types::NameAttribute::Custom(custom) => Some(custom.as_ref()),
                        _ => None,
                    })),
                })
                .collect();
            out.sort_by(|a, b| a.name.cmp(&b.name));
            Ok(out)
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// Builds an envelope from a FETCH row (UID FLAGS INTERNALDATE + the FROM/SUBJECT/DATE
/// header fields). Rows without a UID are skipped. Pure over the fetch row.
fn body_has_attachment(body: &imap_proto::types::BodyStructure<'_>) -> bool {
    use imap_proto::types::BodyStructure;
    let common = match body {
        BodyStructure::Basic { common, .. } | BodyStructure::Text { common, .. } | BodyStructure::Message { common, .. } | BodyStructure::Multipart { common, .. } => common,
    };
    let named = |params: &imap_proto::types::BodyParams<'_>| params.as_ref().is_some_and(|values| values.iter().any(|(key, value)| {
        let key = key.to_ascii_lowercase();
        !value.is_empty() && (key == "name" || key == "filename" || key.starts_with("name*") || key.starts_with("filename*"))
    }));
    named(&common.ty.params) || common.disposition.as_ref().is_some_and(|d| d.ty.eq_ignore_ascii_case("attachment") || named(&d.params)) || match body {
        BodyStructure::Multipart { bodies, .. } => bodies.iter().any(body_has_attachment),
        BodyStructure::Message { body, .. } => body_has_attachment(body),
        _ => false,
    }
}

/// What an envelope reads from the header block a FETCH returns. Pure over
/// the bytes, so the reading is held by tests without a server.
#[derive(Debug, Default, PartialEq)]
struct EnvelopeHeaders {
    subject: String,
    from: String,
    message_id: Option<String>,
    in_reply_to: Option<String>,
    references: Option<String>,
}

/// The fields a message shows or keeps of its head, read by mail-parser out of the lines the rule of both shells
/// reads (`chosen_head`), never out of a line the rule does not know: mail-parser read alone takes `\rFrom:` for a
/// field and the last of two, and showed a sender the phone does not (mail-kopf-feldname). Where `From` or `To` is
/// uncertain (`header_lines.rs`), it shows none; the web view says so from the head lines as well. The thread ids,
/// the date and the unsubscribe ways come from the same lines (mail-kopf-feldname, second commit): of a field
/// written twice the first, as the phone reads it (`parseHeaders` in `net/mime.ts`); mail-parser alone took the
/// last for the date and the Message-ID and the first for the rest.
#[derive(Default)]
struct HeadFields {
    subject: String,
    from: String,
    to: String,
    date_ts: i64,
    message_id: Option<String>,
    first_message_id: Option<String>,
    in_reply_to: Option<String>,
    references: Option<String>,
    list_unsubscribe: Option<String>,
    list_unsubscribe_post: Option<String>,
    /// mail-parser skipped fields of these lines at a header limit (`MailMessage::head_limit`).
    head_limit: bool,
}

/// Whether mail-parser stopped at one of its header limits anywhere in `message` (`MailMessage::head_limit`).
fn hit_a_header_limit(message: &mail_parser::Message<'_>) -> bool {
    message.parts().any(|part| part.flags().contains(mail_parser::PartFlags::HEADER_LIMIT))
}

/// The fields `head_fields` reads, lower case.
const HEAD_FIELDS: [&str; 9] =
    ["subject", "from", "to", "date", "message-id", "in-reply-to", "references", "list-unsubscribe", "list-unsubscribe-post"];

fn head_fields(header_bytes: &[u8]) -> HeadFields {
    let reading = crate::header_lines::read_header_block(header_bytes);
    let chosen = crate::header_lines::chosen_head(&reading, &HEAD_FIELDS);
    let Some(head) = mail_parser::MessageParser::default().parse(&chosen) else {
        return HeadFields::default();
    };
    let shown = |name: &str, field: mail_parser::HeaderName<'_>| {
        if reading.uncertain.contains(name) { String::new() } else { shown_addresses(&head, field) }
    };
    HeadFields {
        subject: header_text(&head, mail_parser::HeaderName::Subject),
        from: shown("from", mail_parser::HeaderName::From),
        to: shown("to", mail_parser::HeaderName::To),
        date_ts: head.date().map(|d| d.to_timestamp() * 1000).unwrap_or(0),
        message_id: head.message_id().map(str::to_string),
        first_message_id: first_message_id(&head, mail_parser::HeaderName::MessageId),
        in_reply_to: first_message_id(&head, mail_parser::HeaderName::InReplyTo),
        references: message_id_list(&head, mail_parser::HeaderName::References),
        list_unsubscribe: raw_header(&head, "List-Unsubscribe"),
        list_unsubscribe_post: raw_header(&head, "List-Unsubscribe-Post"),
        head_limit: hit_a_header_limit(&head),
    }
}

fn envelope_headers(header_bytes: &[u8]) -> EnvelopeHeaders {
    let head = head_fields(header_bytes);
    EnvelopeHeaders {
        subject: head.subject,
        from: head.from,
        message_id: head.first_message_id,
        in_reply_to: head.in_reply_to,
        references: head.references,
    }
}

fn fetch_to_envelope(f: &imap::types::Fetch, uid_validity: Option<u32>) -> Option<MailEnvelope> {
    let uid = f.uid?;
    let EnvelopeHeaders { subject, from, message_id, in_reply_to, references } = envelope_headers(f.header().unwrap_or_default());
    let date_ts = f.internal_date().map(|d| d.timestamp_millis()).unwrap_or(0);
    let seen = f.flags().iter().any(|fl| matches!(fl, imap::types::Flag::Seen));
    let flagged = f.flags().iter().any(|fl| matches!(fl, imap::types::Flag::Flagged));
    let has_attachments = f.bodystructure().map(body_has_attachment);
    // The body's first bytes say nothing about themselves: the header lines
    // that do come along. No body asked for (or none answered): no line.
    let opening_body = f.text().map(|body| base64::engine::general_purpose::STANDARD.encode(body));
    let opening_head = opening_body.as_ref().map(|_| base64::engine::general_purpose::STANDARD.encode(body_form_lines(f.header().unwrap_or_default())));
    let head_lines = f.header().map(|header| base64::engine::general_purpose::STANDARD.encode(shown_head_lines(header)));
    Some(MailEnvelope { uid, uid_validity: Some(epoch_of(uid_validity)), has_attachments, subject, from, date_ts, seen, flagged, message_id, in_reply_to, references, opening_head, opening_body, head_lines })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_list_envelopes(
    host: String,
    port: u16,
    user: String,
    pass: String, auth: Option<MailAuth>,
    mailbox: String,
    offset: u32,
    limit: u32,
    before_uid: Option<u32>,
) -> Result<MailEnvelopePage, String> {
    tauri::async_runtime::spawn_blocking(move || with_session(&host, port, &user, &pass, auth, |session| list_page(session, &mailbox, offset, limit, before_uid)))
        .await
        .map_err(|e| format!("task join failed: {e}"))?
}

/// How far a later page's first look reaches past the place the list says the
/// boundary sat, each way; doubled with every further look (`pageEnvelopes` in
/// net/imap.ts holds the same numbers).
const PAGE_MARGIN: u32 = 20;
/// Looks for a later page's boundary before the page is read the old way.
const MAX_LOOKS: usize = 8;

/// Whether the server told of an expunge since the last call: from then on a
/// sequence number read earlier may name another message (RFC 3501 §7.4.1).
fn sequence_moved<T: std::io::Read + std::io::Write>(session: &mut imap::Session<T>) -> bool {
    let mut moved = false;
    while let Ok(response) = session.unsolicited_responses.try_recv() {
        moved |= matches!(response, imap::types::UnsolicitedResponse::Expunge(_));
    }
    moved
}

/// A page of envelopes, newest first (`mail_list_envelopes`), over any stream.
///
/// Without `UID SEARCH ALL` (plan `mail-abruf`, 2026-12-18): the UIDs of a
/// mailbox rise with its sequence numbers (RFC 3501 §2.3.1.1), so the newest
/// `limit` are the sequence range at the top that EXAMINE's count names, and
/// the newest below `before_uid` the range just below the first message whose
/// UID reaches it, found with `FETCH (UID)` over a short stretch around where
/// the list's own length says it sat. After EXAMINE every command goes by
/// sequence number, which an expunge may not interrupt; anything else — an
/// expunge told anyway, a refused or partial answer, no boundary in
/// `MAX_LOOKS` — reads the page the old way, by every UID.
fn list_page<T: std::io::Read + std::io::Write>(
    session: &mut imap::Session<T>,
    mailbox: &str,
    offset: u32,
    limit: u32,
    before_uid: Option<u32>,
) -> Result<MailEnvelopePage, String> {
    // No message has UID 0 (RFC 3501 §9: `uniqueid = nz-number`), so a boundary of 0 is no
    // boundary, as in the TypeScript client (`pageEnvelopes`, `!beforeUid`): the page by offset.
    let before_uid = before_uid.filter(|before| *before > 0);
    // EXAMINE = read-only select; the server rejects any store attempt.
    let mb = session.examine(mailbox).map_err(|e| format!("examine failed: {e}"))?;
    // What the session heard before, and during the selection, is of the old numbering.
    sequence_moved(session);
    let total = mb.exists;
    // Unread count (read-only SEARCH is allowed after EXAMINE).
    let unseen = session.search("UNSEEN").map(|s| s.len() as u32).unwrap_or(0);
    let want = limit.max(1);
    let range = match before_uid {
        None => Some(top_range(total, offset, want)),
        Some(before) => count_below(session, total, before, offset).map(|below| below_range(below, want)),
    };
    if let Some((lo, hi)) = range {
        if !sequence_moved(session) {
            if lo > hi {
                return Ok(MailEnvelopePage { total, unseen, messages: Vec::new(), ended: true });
            }
            if let Ok(fetches) = session.fetch(format!("{lo}:{hi}"), envelope_fetch_items()) {
                let mut read: Vec<(u32, u32)> = fetches.iter().filter_map(|f| f.uid.map(|uid| (f.message, uid))).collect();
                read.sort_unstable();
                // A server that moves the numbers without telling (a breach of RFC 3501 §7.4.1) could hand back rows of
                // the page above; a row at or over `before_uid` sends the page the old way (review of `mail-abruf`, F1).
                let all_below = before_uid.is_none_or(|before| read.iter().all(|(_, uid)| *uid < before));
                if whole_stretch(&read, fetches.len(), lo, hi) && all_below && !sequence_moved(session) {
                    let mut messages: Vec<MailEnvelope> = fetches.iter().filter_map(|f| fetch_to_envelope(f, mb.uid_validity)).collect();
                    messages.sort_by_key(|m| std::cmp::Reverse(m.uid));
                    // The range reached sequence 1: nothing lies below it.
                    return Ok(MailEnvelopePage { total, unseen, messages, ended: lo == 1 });
                }
            }
        }
    }
    page_the_old_way(session, &mb, offset, limit, unseen, before_uid)
}

/// The page from every UID of the mailbox: the way it was read until 2026-12.
fn page_the_old_way<T: std::io::Read + std::io::Write>(
    session: &mut imap::Session<T>,
    mb: &imap::types::Mailbox,
    offset: u32,
    limit: u32,
    unseen: u32,
    before_uid: Option<u32>,
) -> Result<MailEnvelopePage, String> {
    let total = mb.exists;
    // Page by stable UID, not sequence number. New arrivals change sequence
    // positions and previously caused duplicates/skips between pages.
    let mut uids: Vec<u32> = session
        .uid_search("ALL")
        .map_err(|e| format!("uid search failed: {e}"))?
        .into_iter()
        .collect();
    uids.sort_unstable_by(|a, b| b.cmp(a));
    if let Some(before) = before_uid {
        uids.retain(|uid| *uid < before);
    } else if offset > 0 {
        uids = uids.into_iter().skip(offset as usize).collect();
    }
    // Ended by what the search found below, never by how many the fetch returns.
    let ended = uids.len() <= limit.max(1) as usize;
    uids.truncate(limit.max(1) as usize);
    if uids.is_empty() {
        return Ok(MailEnvelopePage { total, unseen, messages: Vec::new(), ended: true });
    }
    let set = uids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let fetches = session
        .uid_fetch(set, envelope_fetch_items())
        .map_err(|e| format!("fetch failed: {e}"))?;
    let mut messages: Vec<MailEnvelope> = Vec::new();
    for f in fetches.iter() {
        if let Some(env) = fetch_to_envelope(f, mb.uid_validity) {
            messages.push(env);
        }
    }
    messages.sort_by_key(|m| std::cmp::Reverse(m.uid));
    Ok(MailEnvelopePage { total, unseen, messages, ended })
}

/// The `want` messages below the `offset` newest, as a sequence range; empty is `lo > hi`.
fn top_range(exists: u32, offset: u32, want: u32) -> (u32, u32) {
    match exists.checked_sub(offset) {
        Some(hi) if hi >= 1 => (hi.saturating_sub(want - 1).max(1), hi),
        _ => (1, 0),
    }
}

/// The `want` newest of the `below` messages under the boundary.
fn below_range(below: u32, want: u32) -> (u32, u32) {
    if below == 0 {
        (1, 0)
    } else {
        (below.saturating_sub(want - 1).max(1), below)
    }
}

/// How many messages have a UID below `before`, or None when that could not be placed.
fn count_below<T: std::io::Read + std::io::Write>(session: &mut imap::Session<T>, exists: u32, before: u32, offset: u32) -> Option<u32> {
    if exists == 0 {
        return Some(0);
    }
    // What the looks so far proved: up to `under` every UID is below, from `over` on none is.
    let mut under: u32 = 0;
    let mut over: u32 = exists + 1;
    let guess = exists.saturating_sub(offset);
    let mut step = PAGE_MARGIN;
    let mut lo = guess.saturating_sub(step - 1);
    let mut hi = guess.saturating_add(step);
    for _ in 0..MAX_LOOKS {
        lo = lo.max(under + 1);
        hi = hi.min(over - 1);
        if lo > hi {
            return Some(under);
        }
        // An expunge told here stays in the channel: `list_page` reads it before it takes the page.
        let fetches = session.fetch(format!("{lo}:{hi}"), "(UID)").ok()?;
        let mut read: Vec<(u32, u32)> = fetches.iter().filter_map(|f| f.uid.map(|uid| (f.message, uid))).collect();
        read.sort_unstable();
        if !whole_stretch(&read, fetches.len(), lo, hi) {
            return None;
        }
        step = step.saturating_mul(2);
        if read[read.len() - 1].1 < before {
            // Every message here lies below: the boundary is higher up.
            under = hi;
            lo = hi + 1;
            hi = hi.saturating_add(step);
        } else if read[0].1 >= before {
            // Every message here lies at or above: the boundary is further down.
            over = lo;
            hi = lo - 1;
            lo = lo.saturating_sub(step);
        } else {
            return Some(lo - 1 + read.iter().filter(|(_, uid)| *uid < before).count() as u32);
        }
        if over == under + 1 {
            return Some(under);
        }
    }
    None
}

/// Whether a FETCH by sequence number answered `lo..hi` exactly: every number
/// once, nothing else, the UIDs rising with the numbers. `read` is sorted.
fn whole_stretch(read: &[(u32, u32)], answered: usize, lo: u32, hi: u32) -> bool {
    read.len() == answered
        && read.len() as u32 == hi - lo + 1
        && read.iter().enumerate().all(|(i, (seq, _))| *seq == lo + i as u32)
        && read.windows(2).all(|w| w[0].1 < w[1].1)
}

fn fetch_raw<T: std::io::Read + std::io::Write>(session: &mut imap::Session<T>, uid: u32) -> Result<Vec<u8>, String> {
    let fetches = session
        .uid_fetch(uid.to_string(), "(BODY.PEEK[])")
        .map_err(|e| format!("uid fetch failed: {e}"))?;
    let msg = fetches
        .iter()
        .next()
        .ok_or_else(|| "message not found".to_string())?;
    Ok(msg.body().unwrap_or_default().to_vec())
}

fn parse_message(raw: &[u8]) -> Result<mail_parser::Message<'_>, String> {
    mail_parser::MessageParser::default()
        .parse(raw)
        .ok_or_else(|| "unparseable message".to_string())
}

/// The files of a message, in the order the reader numbers them: every part
/// of the message itself that is not a text it shows, an attached message
/// included (the parts inside that message are its own).
///
/// This is THE rule of what is a file, on both shells (Fehlerliste 0.9.0 C6,
/// written out at `isMessageFile` in `packages/ui/src/mail/net/mime.ts`, which
/// the phone's parser follows): every part not divided into others is a file
/// — whatever its type, named or not, attached or inline, a picture the HTML
/// shows by `cid:` included — except the words of the text (a plain or HTML
/// part in a body, by RFC 8621) and the one part of a message of one part read
/// as its words. The reader does not show a `cid:` picture in place, so no
/// file may disappear from the list. One file of example messages holds both
/// parsers (`one_rule_of_what_is_a_file`, `imapAttachmentRule.test.ts`).
///
/// mail-parser 1.0 lists attachments by RFC 8621, which leaves out a picture
/// or a sound the message shows in its body: an image in a multipart/mixed
/// with a file name and no Content-Disposition — how many programs attach a
/// photo —, or one marked `inline` there, which is how Apple Mail attaches
/// one. The reader shows the message's HTML, not those parts, so they would
/// be in no list at all: not shown, not saved, not forwarded. Every part that
/// is not text is a file here, as 0.11 counted them; a text or HTML part is a
/// file when it is in neither body (the calendar of an invitation, a named
/// text file). `mail_fetch_message` numbers this list and
/// `attachment_contents` reads it, so the numbers of one message are one.
///
/// The one part of a message that is shown as its text although the parser
/// calls it a file (`whole_message_text_part`) is not one of them.
fn attachment_parts<'m>(parsed: &'m mail_parser::Message<'_>) -> Vec<mail_parser::MessagePart<'m>> {
    use mail_parser::PartKind;
    let shown = whole_message_text_part(parsed).map(|part| part.id());
    parsed
        .root()
        .parts()
        .filter(|part| Some(part.id()) != shown)
        .filter(|part| {
            part.is_attachment()
                || match part.kind() {
                    PartKind::Multipart => false,
                    PartKind::Text | PartKind::Html => !part.in_text_body() && !part.in_html_body(),
                    PartKind::Binary | PartKind::InlineBinary | PartKind::Message(_) => true,
                }
        })
        .collect()
}

/// The message's own plain-text body, when it has one.
///
/// `body_text(0)` also answers for a message that is HTML only — with a text
/// mail-parser makes out of the markup, hidden parts included. What a reply
/// quotes and a filed note holds is decided in ONE place, the shared mail core
/// (`mailMessageText` in `packages/ui/src/mail/messageText.ts`), from the parts
/// a message really has; the phone's parser and Microsoft Graph report only
/// those, so the same mail gave one quote here and another there (finding
/// 2026-10-09). This reports the part, and nothing made from another one.
///
/// A message of one part in another text type has that part's text
/// (`whole_message_text_part`).
fn plain_text_body(parsed: &mail_parser::Message<'_>) -> Option<String> {
    let Some(part) = parsed.text_body().next() else {
        let part = whole_message_text_part(parsed)?;
        return Some(match part.text() {
            Some(text) => text.into_owned(),
            None => String::from_utf8_lossy(&part.decoded()).into_owned(),
        });
    };
    match part.kind() {
        mail_parser::PartKind::Text => part.text().map(|text| text.into_owned()),
        _ => None,
    }
}

/// The message's own HTML body, when it has one: the first HTML part of its
/// HTML body, not the first part of that body.
///
/// `body_html(0)` answers for a message without any HTML too — with markup
/// mail-parser makes out of the text, a `<br/>` for every line break. The
/// reader shows a message with HTML in its frame and one without in its text
/// view, so over IMAP no message ever reached the text view on the desktop:
/// the addresses in a plain-text mail were no links, and a run of blanks — an
/// indented line, a table made of spaces — fell together (open-items plan
/// 3.76). In a multipart/mixed whose first part is an empty text and whose
/// second is the HTML, it was the empty text made into markup: a reply quoted
/// nothing. The phone's reader and Microsoft Graph report the HTML a message
/// has, and nothing made from another part; so does this now.
fn html_body(parsed: &mail_parser::Message<'_>) -> Option<String> {
    parsed
        .html_body()
        .find(|part| matches!(part.kind(), mail_parser::PartKind::Html))
        .and_then(|part| part.text().map(|html| html.into_owned()))
}

/// Subtypes of text that are data for a program, not words for a person: an
/// invitation, a contact card. The phone's reader (`DATA_TEXT` in
/// `packages/ui/src/mail/net/mime.ts`) holds the same list.
const DATA_TEXT_SUBTYPES: [&str; 5] = ["calendar", "x-vcalendar", "vcard", "x-vcard", "directory"];

/// A token as RFC 2045 spells a type or a subtype.
fn is_media_token(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"!#$%&'*+.^_`|~-".contains(&byte))
}

/// The one part of a message that is not divided into any, where it is words
/// the reader shows as the message's text although they are not text/plain
/// (open-items plan 3.78 no. 12).
///
/// mail-parser lists a text of another subtype — `text/markdown`,
/// `text/x-patch`, `text/enriched` — as an attachment, and a Content-Type the
/// rule cannot read as a type (`text` without a subtype, `text/plain
/// charset=us-ascii` without its semicolon) too. Such a message opened here
/// with no text and one file named "attachment"; on the phone it opened empty.
/// By the rule it is plain text (RFC 2046, 4.1.4; RFC 2045, 5.2), on both
/// shells now: not one attached as a file, and not one that is data
/// (`DATA_TEXT_SUBTYPES`). Inside a multipart such a part is a file
/// (`attachment_parts`).
fn whole_message_text_part<'m>(parsed: &'m mail_parser::Message<'_>) -> Option<mail_parser::MessagePart<'m>> {
    if parsed.text_body().len() > 0 || parsed.html_body().len() > 0 {
        return None;
    }
    let part = parsed.root_part();
    if part.is_multipart() || part.is_message() {
        return None;
    }
    if part
        .content_disposition()
        .is_some_and(|disposition| disposition.ctype().eq_ignore_ascii_case("attachment"))
    {
        return None;
    }
    let words = match part.content_type() {
        None => true,
        Some(ct) => match ct.subtype() {
            Some(sub) if is_media_token(ct.ctype()) && is_media_token(sub) => {
                let sub = sub.to_ascii_lowercase();
                ct.ctype().eq_ignore_ascii_case("text") && sub != "html" && !DATA_TEXT_SUBTYPES.contains(&sub.as_str())
            }
            // No type the rule can read: text/plain.
            _ => true,
        },
    };
    words.then_some(part)
}

/// The name a file of a message is shown and saved by: the first of its file
/// name and its name that is not blank, else "attachment" — the phone's reader
/// (`net/mime.ts`) gives the same (Fehlerliste 0.9.0 F24). mail-parser's own
/// `attachment_name` is the file name wherever one is written, blanks included.
/// Blank is what either takes away: white space (U+0085 included, which JavaScript's
/// `trim` keeps; the phone adds it) and U+FEFF (which Rust's `is_whitespace` keeps).
fn shown_file_name<'m>(part: &mail_parser::MessagePart<'m>) -> &'m str {
    let file_name = part.content_disposition().and_then(|disposition| disposition.attribute("filename"));
    let type_name = part.content_type().and_then(|content_type| content_type.attribute("name"));
    [file_name, type_name]
        .into_iter()
        .flatten()
        .map(|name| name.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}'))
        .find(|name| !name.is_empty())
        .unwrap_or("attachment")
}

/// The raw message as the frontend receives it: standard base64, with padding
/// and without line breaks, of exactly the bytes the server sent. Three
/// transports hand this out — this command, the phone's socket client and
/// Microsoft Graph — and one reader decodes it (`saveEmlFile`); the fixture in
/// the test below is the one `rawFetchContract.test.ts` holds for the other two.
fn raw_message_base64(raw: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(raw)
}

/// The message as the reader receives it, out of the bytes the server sent.
/// Pure, so what is read from a message is held by tests without a server.
fn message_from_raw(raw: &[u8], uid: u32, uid_validity: Option<u32>) -> Result<MailMessage, String> {
    let parsed = parse_message(raw)?;
    let attachments = attachment_parts(&parsed)
        .into_iter()
        .enumerate()
        .map(|(index, part)| MailAttachmentInfo {
            index,
            name: shown_file_name(&part).to_string(),
            mime: part
                .content_type()
                .map(|c| match c.subtype() {
                    Some(sub) => format!("{}/{}", c.ctype(), sub),
                    None => c.ctype().to_string(),
                })
                // A part of a digest that names no type is an enclosed message.
                .unwrap_or_else(|| if part.is_message() { "message/rfc822" } else { "application/octet-stream" }.to_string())
                .to_ascii_lowercase(),
            // The size of the file that is saved or forwarded: its own bytes.
            size: attachment_bytes(&part).len(),
        })
        .collect();
    let head = head_fields(raw);
    Ok(MailMessage {
        uid,
        subject: head.subject,
        from: head.from,
        to: head.to,
        date_ts: head.date_ts,
        text: plain_text_body(&parsed),
        html: html_body(&parsed),
        attachments,
        uid_validity: Some(epoch_of(uid_validity)),
        provider_message_id: head.message_id,
        list_unsubscribe: head.list_unsubscribe,
        list_unsubscribe_post: head.list_unsubscribe_post,
        head_lines: base64::engine::general_purpose::STANDARD.encode(shown_head_lines(raw)),
        head_limit: head.head_limit || hit_a_header_limit(&parsed),
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_fetch_message(
    host: String,
    port: u16,
    user: String,
    pass: String, auth: Option<MailAuth>,
    mailbox: String,
    uid: u32,
    uid_validity: u32,
) -> Result<MailMessage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            let (raw, epoch) = read_one(session, &mailbox, uid_validity, uid)?;
            message_from_raw(&raw, uid, epoch)
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_fetch_raw(
    host: String,
    port: u16,
    user: String,
    pass: String, auth: Option<MailAuth>,
    mailbox: String,
    uid: u32,
    uid_validity: u32,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            let (raw, _) = read_one(session, &mailbox, uid_validity, uid)?;
            Ok(raw_message_base64(&raw))
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

#[tauri::command]
// Keep the flat IPC parameters used by existing callers; auth is optional.
#[allow(clippy::too_many_arguments)]
pub async fn mail_fetch_attachment(
    host: String,
    port: u16,
    user: String,
    pass: String, auth: Option<MailAuth>,
    mailbox: String,
    uid: u32,
    index: usize,
    uid_validity: u32,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            let (raw, _) = read_one(session, &mailbox, uid_validity, uid)?;
            attachment_contents(&raw, &[index])?
                .pop()
                .map(|found| found.content_base64)
                .ok_or_else(|| "attachment not found".to_string())
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// What the frontend reads as "the mailbox is not the one the message was read
/// in any more" (`MAIL_MAILBOX_CHANGED` in the shared mail client).
const MAILBOX_CHANGED: &str = "MAIL_MAILBOX_CHANGED";

/// The bytes a base64 body stands for, read as mail really writes it.
///
/// Nothing in a body is a reason to give the file up. What is not base64 is
/// passed over (the line breaks, a blank, any other character, as RFC 2045
/// 6.8 asks), and a `=` ends a group wherever it stands — two characters are
/// one byte, three are two — with the reading going on behind it. A generator
/// that pads every line on its own, or joins two encodings into one, writes
/// exactly that. The parser reads it so, and so does the phone's reader
/// (`base64Bytes` in `packages/ui/src/mail/net/mime.ts`); a strict decoder
/// does not, and this used to be one (finding 2026-10-12). It refused such a
/// body, the file was then handed out as the parser's UTF-8 reading of it, and
/// a list written in Latin-1 was saved and forwarded as another file than the
/// one attached.
///
/// The end of the body ends a group like a `=` does, so a last group without
/// its padding is read. A single character of a group — in front of a `=` or
/// at the end — is six bits and no byte: mail-parser 1.0 reads it so (0.11
/// made the start of a byte of it in front of a `=`), and so do the other two
/// readers, so a text file and any other file are read alike on both shells.
fn base64_bytes(body: &[u8]) -> Vec<u8> {
    /// Two characters of an open group are one byte, three are two.
    fn end_group(out: &mut Vec<u8>, group: u32, count: u8) {
        match count {
            2 => out.push((group >> 4) as u8),
            3 => out.extend_from_slice(&[(group >> 10) as u8, (group >> 2) as u8]),
            _ => {}
        }
    }
    let mut out = Vec::with_capacity(body.len() / 4 * 3 + 3);
    // The characters of the open group, six bits each, and how many they are.
    let (mut group, mut count) = (0u32, 0u8);
    for &byte in body {
        let six_bits = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => {
                end_group(&mut out, group, count);
                (group, count) = (0, 0);
                continue;
            }
            _ => continue,
        };
        group = (group << 6) | u32::from(six_bits);
        count += 1;
        if count == 4 {
            out.extend_from_slice(&group.to_be_bytes()[1..]);
            (group, count) = (0, 0);
        }
    }
    end_group(&mut out, group, count);
    out
}

/// Quoted-printable with the transfer encoding taken off, as mail really comes.
///
/// `=XX` is a byte, `=` at the end of a line joins it to the next, blanks at
/// the end of a line were added on the way and go — and an `=` that is neither
/// stays what it is. That last part is why this is not a strict decoder:
/// mail-parser 0.11's own gave the whole part up on one stray `=` (1.0 reports
/// it as a problem), the parser's reading of a message does not, and no mail
/// program does. A CSV from
/// a generator that left one `=` unencoded was then handed out as the parser's
/// UTF-8 reading of it — another file than the one that was sent, and nothing
/// said so. For a well-formed body the two answer alike (held by a test).
fn quoted_printable_bytes(body: &[u8]) -> Vec<u8> {
    #[derive(Clone, Copy)]
    enum State {
        Plain,
        /// After `=`.
        Escape,
        /// After `=` and one hex digit: the digit as written, and its value.
        Digit(u8, u8),
    }
    let hex = |byte: u8| (byte as char).to_digit(16).map(|digit| digit as u8);
    let mut out = Vec::with_capacity(body.len());
    let mut state = State::Plain;
    // Blanks written since the last other byte of this line.
    let mut blanks = 0usize;
    let mut line_end: &[u8] = b"\n";
    for &byte in body {
        match byte {
            b'=' => match state {
                State::Plain => state = State::Escape,
                // `==`: the first one was itself; this one may open an escape.
                State::Escape => {
                    out.push(b'=');
                    blanks = 0;
                }
                State::Digit(written, _) => {
                    out.extend_from_slice(&[b'=', written]);
                    blanks = 0;
                    state = State::Escape;
                }
            },
            b'\n' => {
                match state {
                    // A soft line break: the line goes on.
                    State::Escape => {}
                    State::Digit(written, _) => {
                        out.extend_from_slice(&[b'=', written]);
                        out.extend_from_slice(line_end);
                    }
                    State::Plain => {
                        out.truncate(out.len().saturating_sub(blanks));
                        out.extend_from_slice(line_end);
                    }
                }
                state = State::Plain;
                blanks = 0;
            }
            b'\r' => line_end = b"\r\n",
            _ => match state {
                State::Plain => {
                    blanks = if byte.is_ascii_whitespace() { blanks + 1 } else { 0 };
                    out.push(byte);
                }
                State::Escape => match hex(byte) {
                    Some(value) => state = State::Digit(byte, value),
                    // Blanks between `=` and the end of its line.
                    None if byte.is_ascii_whitespace() => {}
                    None => {
                        out.extend_from_slice(&[b'=', byte]);
                        blanks = 0;
                        state = State::Plain;
                    }
                },
                State::Digit(written, high) => {
                    match hex(byte) {
                        Some(low) => out.push((high << 4) | low),
                        None => out.extend_from_slice(&[b'=', written, byte]),
                    }
                    blanks = 0;
                    state = State::Plain;
                }
            },
        }
    }
    if let State::Digit(written, _) = state {
        out.extend_from_slice(&[b'=', written]);
    }
    out
}

/// The bytes of one attachment as the sender attached them.
///
/// `decoded()` is that for a binary part. For a part the parser reads as TEXT
/// it is not: mail-parser hands out the text decoded to UTF-8, so a CSV written
/// in Windows-1252 would be saved and forwarded as a different file, and one
/// whose charset is not declared would lose every byte that is not UTF-8. The
/// file's own bytes are still in the message — the part's raw body with only
/// the transfer encoding taken off — and those are what a file is.
fn attachment_bytes(part: &mail_parser::MessagePart) -> Vec<u8> {
    use mail_parser::Encoding;
    if !part.is_text() {
        return part.decoded().into_owned();
    }
    let body = part.raw_body();
    match part.encoding() {
        Encoding::None => body.to_vec(),
        Encoding::QuotedPrintable => quoted_printable_bytes(body),
        Encoding::Base64 => base64_bytes(body),
    }
}

/// What the parser hands out as a part's content: the text of a text part,
/// in UTF-8, and the decoded bytes of any other.
#[cfg(test)]
fn part_contents(part: &mail_parser::MessagePart) -> Vec<u8> {
    match part.text() {
        Some(text) => text.into_owned().into_bytes(),
        None => part.decoded().into_owned(),
    }
}

/// The attachments a caller names, out of ONE parse of the message.
///
/// `indexes` are positions in `attachment_parts` — the list
/// `mail_fetch_message` reported. They come back in the order asked, each once; one the message
/// does not have is simply absent from the answer, because a file that is not
/// there must not take the others with it.
fn attachment_contents(raw: &[u8], indexes: &[usize]) -> Result<Vec<FetchedAttachment>, String> {
    let parsed = parse_message(raw)?;
    let parts: Vec<_> = attachment_parts(&parsed);
    let mut found: Vec<FetchedAttachment> = Vec::with_capacity(indexes.len());
    for &index in indexes {
        if found.iter().any(|f| f.index == index) {
            continue;
        }
        if let Some(part) = parts.get(index) {
            found.push(FetchedAttachment {
                index,
                content_base64: base64::engine::general_purpose::STANDARD.encode(attachment_bytes(part)),
            });
        }
    }
    Ok(found)
}

/// Every attachment of one message the caller names, from ONE fetch of it.
///
/// `mail_fetch_attachment` loads the whole message for a single file, so the
/// three files of one mail were three full downloads. A forward wants all of
/// them at once, and this is the same cost as opening the message once more.
///
/// `uid_validity` is the mailbox epoch the message was READ under. A UID names
/// a message only within its epoch: once the server has renumbered the mailbox
/// the same number is another message, and its files must not end up on a
/// draft that says it forwards this one.
#[tauri::command]
// The flat IPC parameters of the commands beside it, plus the two of its own.
#[allow(clippy::too_many_arguments)]
pub async fn mail_fetch_attachments(
    host: String,
    port: u16,
    user: String,
    pass: String, auth: Option<MailAuth>,
    mailbox: String,
    uid: u32,
    indexes: Vec<usize>,
    uid_validity: u32,
) -> Result<Vec<FetchedAttachment>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            let (raw, _) = read_one(session, &mailbox, uid_validity, uid)?;
            attachment_contents(&raw, &indexes)
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// Builds the draft MIME (multipart/alternative when HTML is present;
/// RFC 2047 header encoding via mail-builder). Extracted for the roundtrip
/// unit test below.
fn build_draft_mime(to: &str, cc: &str, bcc: &str, subject: &str, text: &str, html: Option<&str>, attachments: &[crate::mail_smtp::MailAttachment]) -> Result<Vec<u8>, String> {
    crate::mail_smtp::validate_headers(&[to, cc, bcc, subject])?;
    let mut builder = mail_builder::MessageBuilder::new()
        .to(crate::mail_smtp::address_header(to))
        .subject(subject.to_string())
        .text_body(text.to_string());
    // A stored draft keeps Cc and Bcc so the user's mail client shows them.
    if !cc.trim().is_empty() {
        builder = builder.cc(crate::mail_smtp::address_header(cc));
    }
    if !bcc.trim().is_empty() {
        builder = builder.bcc(crate::mail_smtp::address_header(bcc));
    }
    if let Some(html) = html {
        builder = builder.html_body(html.to_string());
    }
    builder = crate::mail_smtp::attach_all(builder, attachments)?;
    builder
        .write_to_vec()
        .map_err(|e| format!("mime build failed: {e}"))
}

/// Stage 6 "Mail-raus": stores a DRAFT in the user's own mailbox via IMAP
/// APPEND with the \Draft flag (the user's regular mail program can open and
/// send it) — complementary to direct submission via `mail_smtp::mail_send`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_append_draft(
    host: String,
    port: u16,
    user: String,
    pass: String, auth: Option<MailAuth>,
    mailbox: String,
    to: String,
    subject: String,
    text: String,
    html: Option<String>,
    attachments: Option<Vec<crate::mail_smtp::MailAttachment>>,
    cc: Option<String>,
    bcc: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mime = build_draft_mime(&to, &cc.unwrap_or_default(), &bcc.unwrap_or_default(), &subject, &text, html.as_deref(), attachments.as_deref().unwrap_or(&[]))?;
        crate::mail_smtp::validate_headers(&[&mailbox])?;
        with_session(&host, port, &user, &pass, auth, |session| {
            session
                // The IMAP library quotes mailbox names itself, exactly once.
                .append_with_flags(&mailbox, &mime, &[imap::types::Flag::Draft])
                .map_err(|e| format!("append failed: {e}"))?;
            Ok(())
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

// ---- Mailbox actions (mail-client E4) -------------------------------------

/// IMAP quoted-string escape for a free-text SEARCH term (backslash + quote). Pure.
fn escape_imap_string(s: &str) -> Result<String, String> {
    if s.contains(['\r', '\n', '\0']) {
        return Err("Invalid IMAP argument".into());
    }
    Ok(s.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Builds the SEARCH argument for a free-text query. A non-ASCII query gets a
/// `CHARSET UTF-8` prefix so servers know the quoted bytes are UTF-8 (RFC 3501
/// forbids raw 8-bit in a quoted string without it — strict servers answer
/// `BAD [BADCHARSET]` otherwise). ASCII queries stay bare for maximum
/// compatibility. Pure.
fn build_search_arg(query: &str) -> Result<String, String> {
    let body = format!("TEXT \"{}\"", escape_imap_string(query)?);
    if query.is_ascii() {
        Ok(body)
    } else {
        Ok(format!("CHARSET UTF-8 {body}"))
    }
}

/// Sets or clears the `\Seen` flag on a message.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_set_seen(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>, mailbox: String, uid: u32, uid_validity: u32, seen: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| write_one(session, &mailbox, uid_validity, uid, OneWrite::Seen(seen)))
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// Sets or clears the RFC 3501 `\Flagged` marker on a message.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_set_flagged(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>, mailbox: String, uid: u32, uid_validity: u32, flagged: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| write_one(session, &mailbox, uid_validity, uid, OneWrite::Flagged(flagged)))
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// Sets or clears the `$Junk` keyword and its counterpart `$NotJunk` (S12).
///
/// Both are CUSTOM keywords, not system flags: a server may refuse them outright
/// (no `\*` in PERMANENTFLAGS), and one that stores them may still train nothing
/// from them. So this is allowed to fail, and the caller treats a failure as
/// "not trained" rather than as a failed action — the move into the junk folder
/// is what carries the message where it belongs.
///
/// The pair is kept consistent: marking junk clears `$NotJunk` and the other way
/// round, so a message never carries both at once.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_set_junk(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>, mailbox: String, uid: u32, uid_validity: u32, junk: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| write_one(session, &mailbox, uid_validity, uid, OneWrite::Junk(junk)))
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// Creates a mailbox. Used when an account has no junk folder at all — Plainva
/// offers to make one rather than moving mail into a name it invented.
#[tauri::command]
pub async fn mail_create_mailbox(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            session.create(&name).map_err(|e| format!("create failed: {e}"))?;
            // Not every server subscribes a freshly created mailbox, and an
            // unsubscribed folder is invisible in clients that list by
            // subscription. Best-effort: the folder exists either way.
            let _ = session.subscribe(&name);
            Ok(())
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum MailBulkAction { Seen { value: bool }, Flagged { value: bool }, Move { target: String }, Delete }

#[derive(Serialize)]
pub struct MailBulkResult { uid: u32, status: &'static str, reason: Option<&'static str> }

fn uid_flags<T: std::io::Read + std::io::Write>(session: &mut imap::Session<T>, uids: &[u32]) -> Result<std::collections::HashMap<u32, (bool, bool)>, String> {
    let set = uids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let rows = session.uid_fetch(set, "(UID FLAGS)").map_err(|_| "Could not verify message flags")?;
    Ok(rows.iter().filter_map(|f| f.uid.map(|uid| (uid, (
        f.flags().iter().any(|v| matches!(v, imap::types::Flag::Seen)),
        f.flags().iter().any(|v| matches!(v, imap::types::Flag::Flagged)),
    )))).collect())
}

/// No automatic replay after an uncertain write. The existing account pool
/// owns the session throughout SELECT, verification, mutation and read-back.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_bulk_action(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>, mailbox: String, uids: Vec<u32>, uid_validity: u32, action: MailBulkAction) -> Result<Vec<MailBulkResult>, String> {
    if uids.len() > 100 || uids.contains(&0) { return Err("Invalid mail UID batch".into()); }
    if uids.is_empty() { return Ok(vec![]); }
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| bulk_in(session, &mailbox, &uids, uid_validity, &action))
    }).await.map_err(|_| "Mail task failed".to_string())?
}

/// The bulk action in a session: `SELECT`, the epoch, then the UID commands.
fn bulk_in<T: std::io::Read + std::io::Write>(session: &mut imap::Session<T>, mailbox: &str, uids: &[u32], uid_validity: u32, action: &MailBulkAction) -> Result<Vec<MailBulkResult>, String> {
    let selected = session.select(mailbox).map_err(|_| "Could not open the mailbox")?;
    let all_failed = |reason| uids.iter().map(|uid| MailBulkResult { uid: *uid, status: "failed", reason: Some(reason) }).collect();
    if same_epoch(uid_validity, selected.uid_validity).is_err() { return Ok(all_failed("changed")); }
    let caps = session.capabilities().map_err(|_| "Could not read mailbox capabilities")?;
    if (matches!(action, MailBulkAction::Move { .. }) && !caps.has_str("MOVE")) || (matches!(action, MailBulkAction::Delete) && !caps.has_str("UIDPLUS")) { return Ok(all_failed("unsupported")); }
    let before = uid_flags(session, uids)?;
    let present: Vec<u32> = uids.iter().copied().filter(|uid| before.contains_key(uid)).collect();
    if present.is_empty() { return Ok(all_failed("missing")); }
    let set = present.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let changed = match action {
        MailBulkAction::Seen { value } => session.uid_store(&set, if *value { "+FLAGS (\\Seen)" } else { "-FLAGS (\\Seen)" }).map(|_| ()),
        MailBulkAction::Flagged { value } => session.uid_store(&set, if *value { "+FLAGS (\\Flagged)" } else { "-FLAGS (\\Flagged)" }).map(|_| ()),
        MailBulkAction::Move { target } => if target == mailbox { Ok(()) } else { session.uid_mv(&set, target) },
        MailBulkAction::Delete => session.uid_store(&set, "+FLAGS (\\Deleted)").and_then(|_| session.uid_expunge(&set)).map(|_| ()),
    };
    let after = uid_flags(session, &present);
    Ok(uids.iter().map(|uid| {
        if !before.contains_key(uid) { return MailBulkResult { uid: *uid, status: "failed", reason: Some("missing") }; }
        let applied = after.as_ref().ok().is_some_and(|flags| match action {
            MailBulkAction::Seen { value } => flags.get(uid).is_some_and(|v| v.0 == *value),
            MailBulkAction::Flagged { value } => flags.get(uid).is_some_and(|v| v.1 == *value),
            MailBulkAction::Move { target } if target == mailbox => true,
            _ => changed.is_ok() && !flags.contains_key(uid),
        });
        if applied { MailBulkResult { uid: *uid, status: "done", reason: None } }
        else { MailBulkResult { uid: *uid, status: if after.is_err() || matches!(action, MailBulkAction::Move { .. } | MailBulkAction::Delete) { "uncertain" } else { "failed" }, reason: Some(if after.is_err() { "connection" } else { "rejected" }) } }
    }).collect())
}

/// Permanent deletion requires targeted UID EXPUNGE. Temporarily clearing
/// other clients' Deleted flags cannot make global EXPUNGE safe under races.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_delete_message(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>, mailbox: String, uid: u32, uid_validity: u32) -> Result<(), String> {
    let result = mail_bulk_action(host, port, user, pass, auth, mailbox, vec![uid], uid_validity, MailBulkAction::Delete).await?;
    if result.first().is_some_and(|r| r.status == "done") { Ok(()) }
    else if result.first().is_some_and(|r| r.reason == Some("changed")) { Err(MAILBOX_CHANGED.into()) }
    else if result.first().is_some_and(|r| r.reason == Some("unsupported")) { Err("MAIL_BULK_UNSUPPORTED".into()) }
    else { Err("The mail server did not confirm the deletion".into()) }
}

/// Moves a message to another mailbox (used for both "move" and "delete to
/// Trash"). Uses the MOVE extension; deletion stays reversible.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_move_message(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>, mailbox: String, uid: u32, uid_validity: u32, target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| write_one(session, &mailbox, uid_validity, uid, OneWrite::Move(&target)))
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// Full-text SEARCH in a mailbox (read-only EXAMINE); returns matching UIDs,
/// newest first.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_search(host: String, port: u16, user: String, pass: String, auth: Option<MailAuth>, mailbox: String, query: String) -> Result<Vec<u32>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            session.examine(&mailbox).map_err(|e| format!("examine failed: {e}"))?;
            let search = build_search_arg(&query)?;
            let uids = session.uid_search(&search).map_err(|e| format!("search failed: {e}"))?;
            let mut v: Vec<u32> = uids.into_iter().collect();
            v.sort_unstable_by(|a, b| b.cmp(a));
            Ok(v)
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// Searches a mailbox and returns the matching ENVELOPES (newest first), not
/// just UIDs — so hits that are not in the currently loaded page still show.
/// The fetch is capped so a very broad query cannot pull an unbounded set.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_search_envelopes(
    host: String,
    port: u16,
    user: String,
    pass: String, auth: Option<MailAuth>,
    mailbox: String,
    query: String,
    limit: u32,
) -> Result<Vec<MailEnvelope>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            let selected = session.examine(&mailbox).map_err(|e| format!("examine failed: {e}"))?;
            let search = build_search_arg(&query)?;
            let uids = session.uid_search(&search).map_err(|e| format!("search failed: {e}"))?;
            let mut ordered: Vec<u32> = uids.into_iter().collect();
            ordered.sort_unstable_by(|a, b| b.cmp(a)); // highest UID = newest first
            let cap = limit.min(500) as usize;
            ordered.truncate(cap.max(1));
            if ordered.is_empty() {
                return Ok(Vec::new());
            }
            let set = ordered.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
            let fetches = session
                .uid_fetch(set, envelope_fetch_items())
                .map_err(|e| format!("fetch failed: {e}"))?;
            let mut messages: Vec<MailEnvelope> = fetches.iter().filter_map(|f| fetch_to_envelope(f, selected.uid_validity)).collect();
            // The server may return the set in any order; sort newest first by date.
            messages.sort_by_key(|m| std::cmp::Reverse(m.date_ts));
            Ok(messages)
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

/// Returns the newest flagged messages from one mailbox (server-side filter).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mail_list_flagged_envelopes(
    host: String,
    port: u16,
    user: String,
    pass: String, auth: Option<MailAuth>,
    mailbox: String,
    limit: u32,
) -> Result<Vec<MailEnvelope>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_session(&host, port, &user, &pass, auth, |session| {
            let selected = session.examine(&mailbox).map_err(|e| format!("examine failed: {e}"))?;
            let mut ordered: Vec<u32> = session.uid_search("FLAGGED").map_err(|e| format!("search flagged failed: {e}"))?.into_iter().collect();
            ordered.sort_unstable_by(|a, b| b.cmp(a));
            ordered.truncate(limit.clamp(1, 500) as usize);
            if ordered.is_empty() {
                return Ok(Vec::new());
            }
            let set = ordered.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
            let fetches = session
                .uid_fetch(set, envelope_fetch_items())
                .map_err(|e| format!("fetch failed: {e}"))?;
            let mut messages: Vec<MailEnvelope> = fetches.iter().filter_map(|f| fetch_to_envelope(f, selected.uid_validity)).collect();
            messages.sort_by_key(|m| std::cmp::Reverse(m.date_ts));
            Ok(messages)
        })
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_special_use_role_the_server_states() {
        // Gmail: the spam folder is `\Junk` in every display language.
        assert_eq!(special_use_role(["\\HasNoChildren", "\\Junk"]), Some("junk"));
        assert_eq!(special_use_role(["\\hasnochildren", "\\TRASH"]), Some("trash"));
        assert_eq!(special_use_role(["\\Sent"]), Some("sent"));
        assert_eq!(special_use_role(["\\Drafts"]), Some("drafts"));
        assert_eq!(special_use_role(["\\Archive"]), Some("archive"));
        // Views, not folders to file into; and a keyword without the backslash
        // is not a system flag.
        assert_eq!(special_use_role(["\\All"]), None);
        assert_eq!(special_use_role(["\\Flagged", "\\Important"]), None);
        assert_eq!(special_use_role(["Junk"]), None);
        assert_eq!(special_use_role(Vec::<&str>::new()), None);
    }

    #[test]
    fn rejects_search_command_injection() {
        for query in ["x\r\nA9 LOGOUT", "x\nUID STORE 1 +FLAGS (\\Deleted)", "x\0y"] {
            assert!(build_search_arg(query).is_err());
        }
        assert_eq!(build_search_arg("a\\\"b").unwrap(), "TEXT \"a\\\\\\\"b\"");
    }

    #[test]
    fn draft_keeps_bcc_unicode_names_and_attachment_bytes() {
        let name = format!("{}.pdf", "Grüße-日本語-".repeat(20));
        let attachments = [crate::mail_smtp::MailAttachment { name: name.clone(), mime: "application/pdf".into(), content_base64: "AAECA//+".into() }];
        let mime = build_draft_mime("to@example.invalid", "cc@example.invalid", "bcc@example.invalid", "Grüße 日本語", "", Some("<p>Hallo</p>"), &attachments).unwrap();
        let parsed = parse_message(&mime).unwrap();
        assert_eq!(header_text(&parsed, mail_parser::HeaderName::Subject), "Grüße 日本語");
        assert_eq!(address_text(parsed.headers().value(mail_parser::HeaderName::Bcc).and_then(|h| h.as_address())), "bcc@example.invalid");
        let part = parsed.attachments().next().unwrap();
        assert_eq!(part.attachment_name(), Some(name.as_str()));
        assert_eq!(part_contents(&part), [0, 1, 2, 3, 255, 254]);
        assert!(build_draft_mime("to@example.invalid", "", "", "x\r\nBcc: injected@example.invalid", "", None, &[]).is_err());
    }

    /// A stored draft carries every recipient with its name, as the sent mail does
    /// (`address_header` in mail_smtp.rs), so another client opens it with the same fields.
    #[test]
    fn a_draft_keeps_each_recipient_and_its_name() {
        let mime = build_draft_mime("\"Doe, John\" <john@example.org>, b@y.org", "Jörg <joerg@example.org>", "", "x", "", None, &[]).unwrap();
        let parsed = parse_message(&mime).unwrap();
        let to: Vec<(Option<&str>, Option<&str>)> = parsed.to().unwrap().mailboxes().map(|a| (a.name(), a.address())).collect();
        assert_eq!(to, vec![(Some("Doe, John"), Some("john@example.org")), (None, Some("b@y.org"))]);
        let cc = parsed.cc().unwrap().first().unwrap();
        assert_eq!((cc.name(), cc.address()), (Some("Jörg"), Some("joerg@example.org")));
    }

    #[test]
    fn received_inline_image_keeps_cid_and_binary_payload() {
        let raw = b"MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=B\r\n\r\n--B\r\nContent-Type: text/html\r\n\r\n<img src=\"cid:picture\">\r\n--B\r\nContent-Type: image/png\r\nContent-ID: <picture>\r\nContent-Disposition: inline; filename=picture.png\r\nContent-Transfer-Encoding: base64\r\n\r\nAAECA//+\r\n--B--\r\n";
        let parsed = parse_message(raw).unwrap();
        assert!(parsed.body_html(0).unwrap().contains("cid:picture"));
        let part = parsed.attachments().next().unwrap();
        assert_eq!(part.content_id(), Some("picture"));
        assert_eq!(part_contents(&part), [0, 1, 2, 3, 255, 254]);
    }

    #[test]
    fn escapes_imap_search_strings() {
        assert_eq!(escape_imap_string("hello").unwrap(), "hello");
        assert_eq!(escape_imap_string("a\"b").unwrap(), "a\\\"b");
        assert_eq!(escape_imap_string("a\\b").unwrap(), "a\\\\b");
        assert_eq!(escape_imap_string("Drafts \\\"Team\\\"").unwrap(), "Drafts \\\\\\\"Team\\\\\\\"");
    }

    #[test]
    fn search_arg_declares_utf8_only_for_non_ascii() {
        assert_eq!(build_search_arg("invoice").unwrap(), "TEXT \"invoice\"");
        // A non-ASCII query gets the CHARSET prefix so strict servers accept it.
        assert_eq!(build_search_arg("Grüße").unwrap(), "CHARSET UTF-8 TEXT \"Grüße\"");
        assert_eq!(build_search_arg("日本語").unwrap(), "CHARSET UTF-8 TEXT \"日本語\"");
    }

    #[test]
    fn loopback_hosts_are_recognized() {
        assert!(is_loopback_host("127.0.0.1"));
        assert!(is_loopback_host("localhost"));
        assert!(is_loopback_host("LocalHost"));
        assert!(is_loopback_host("::1"));
        assert!(is_loopback_host("[::1]"));
        assert!(is_loopback_host("127.5.5.5")); // whole 127.0.0.0/8 is loopback
        assert!(!is_loopback_host("imap.gmail.com"));
        assert!(!is_loopback_host("10.0.0.1"));
        assert!(!is_loopback_host("192.168.1.1"));
        assert!(!is_loopback_host("example.com"));
    }

    #[test]
    fn tls_config_builds_for_both_host_kinds() {
        // Smoke: the loopback (accept-any) and the real-host (webpki) configs
        // both construct without panicking.
        let _loopback = tls_config_for("127.0.0.1");
        let _real = tls_config_for("imap.fastmail.com");
    }

    /// A self-signed certificate for `imap.example.test` and `127.0.0.1`
    /// (tests/fixtures/tls/README.md): no root in webpki-roots vouches for it.
    fn self_signed_server(versions: &[&'static rustls::SupportedProtocolVersion]) -> Arc<rustls::ServerConfig> {
        let cert = rustls::pki_types::CertificateDer::from(
            include_bytes!("../tests/fixtures/tls/self-signed-cert.der").to_vec(),
        );
        let key = rustls::pki_types::PrivateKeyDer::Pkcs8(rustls::pki_types::PrivatePkcs8KeyDer::from(
            include_bytes!("../tests/fixtures/tls/self-signed-key.pk8.der").to_vec(),
        ));
        Arc::new(
            rustls::ServerConfig::builder_with_provider(tls_provider())
                .with_protocol_versions(versions)
                .expect("versions")
                .with_no_client_auth()
                .with_single_cert(vec![cert], key)
                .expect("server cert"),
        )
    }

    /// Runs a whole handshake in memory between `tls_config_for(host)` and the
    /// self-signed server offering `versions`; returns the negotiated version or
    /// the first error of either side.
    fn handshake_with(
        host: &str,
        versions: &[&'static rustls::SupportedProtocolVersion],
    ) -> Result<rustls::ProtocolVersion, rustls::Error> {
        let name = rustls::pki_types::ServerName::try_from(host.to_string()).expect("server name");
        let mut client = rustls::ClientConnection::new(Arc::new(tls_config_for(host)), name)?;
        let mut server = rustls::ServerConnection::new(self_signed_server(versions)).expect("server");
        for _ in 0..10 {
            let mut wire = Vec::new();
            while client.wants_write() {
                client.write_tls(&mut wire).expect("client writes");
            }
            let mut rd = &wire[..];
            while !rd.is_empty() {
                server.read_tls(&mut rd).expect("server reads");
            }
            if let Err(e) = server.process_new_packets() {
                // The server's alert, if any, still goes back to the client.
                let mut alert = Vec::new();
                while server.wants_write() {
                    server.write_tls(&mut alert).expect("server writes");
                }
                return Err(e);
            }
            let mut wire = Vec::new();
            while server.wants_write() {
                server.write_tls(&mut wire).expect("server writes");
            }
            let mut rd = &wire[..];
            while !rd.is_empty() {
                client.read_tls(&mut rd).expect("client reads");
            }
            client.process_new_packets()?;
            if !client.is_handshaking() && !server.is_handshaking() {
                return Ok(client.protocol_version().expect("negotiated"));
            }
        }
        panic!("handshake did not finish");
    }

    #[test]
    fn loopback_config_accepts_a_self_signed_certificate() {
        // Proton Bridge and other local relays present such a certificate.
        assert_eq!(handshake_with("127.0.0.1", rustls::DEFAULT_VERSIONS), Ok(rustls::ProtocolVersion::TLSv1_3));
        // TLS 1.2 stays offered (the crate's `tls12` feature), as before.
        assert_eq!(handshake_with("127.0.0.1", &[&rustls::version::TLS12]), Ok(rustls::ProtocolVersion::TLSv1_2));
    }

    #[test]
    fn real_host_config_verifies_the_chain_and_refuses_a_self_signed_certificate() {
        let refused = handshake_with("imap.example.test", rustls::DEFAULT_VERSIONS);
        assert!(
            matches!(
                refused,
                Err(rustls::Error::InvalidCertificate(rustls::CertificateError::UnknownIssuer))
            ),
            "{refused:?}"
        );
    }

    #[test]
    fn transports_use_ring_with_its_default_suites_and_groups() {
        // What `ClientConfig::builder()` resolved to before rustls 0.23.49
        // deprecated it: ring (the only provider built) with its default
        // suites and key exchange groups. The versions are asserted by the
        // loopback handshakes above.
        #[expect(deprecated, reason = "the provider tls_provider() names")]
        let ring = rustls::crypto::ring::default_provider();
        let names = |p: &rustls::crypto::CryptoProvider| {
            (
                p.cipher_suites.iter().map(|s| s.suite()).collect::<Vec<_>>(),
                p.kx_groups.iter().map(|g| g.name()).collect::<Vec<_>>(),
            )
        };
        for host in ["127.0.0.1", "imap.example.test"] {
            let config = tls_config_for(host);
            assert_eq!(names(config.crypto_provider()), names(&ring), "{host}");
        }
    }

    const SAMPLE: &[u8] = b"From: Anna Beispiel <anna@example.org>\r\nTo: marco@example.org\r\nSubject: =?utf-8?q?Gr=C3=BC=C3=9Fe?=\r\nDate: Mon, 20 Jul 2026 10:00:00 +0200\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=B\r\n\r\n--B\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHallo Welt\r\n--B\r\nContent-Type: application/pdf; name=doc.pdf\r\nContent-Disposition: attachment; filename=doc.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0=\r\n--B--\r\n";

    #[test]
    fn draft_mime_roundtrips_through_the_parser() {
        let mime = build_draft_mime("empfaenger@example.org", "", "", "Grüße aus Plainva", "Hallo Welt", Some("<p>Hallo <b>Welt</b></p>"), &[])
            .expect("builds");
        let parsed = parse_message(&mime).expect("parses");
        assert_eq!(header_text(&parsed, mail_parser::HeaderName::Subject), "Grüße aus Plainva");
        assert_eq!(
            address_text(parsed.headers().value(mail_parser::HeaderName::To).and_then(|h| h.as_address())),
            "empfaenger@example.org"
        );
        assert_eq!(parsed.body_text(0).as_deref(), Some("Hallo Welt"));
        assert!(parsed.body_html(0).expect("html part").contains("<b>Welt</b>"));
    }

    /// One class for every address field the reader shows (sender, To; the desktop shows no Cc): where the parser
    /// reads no mailbox, or not every one, though the header has words, the header as written, decoded, as the
    /// phone shows it. The
    /// same headers and texts stand in `apps/mobile/src/services/mail/addressHeadersShown.test.ts`.
    #[test]
    fn an_address_header_the_parser_does_not_read_whole_is_shown_as_written() {
        let cases: &[(&str, &str)] = &[
            ("undisclosed-recipients:;", "undisclosed-recipients:;"),
            ("Kein Empf\u{e4}nger", "Kein Empf\u{e4}nger"),
            ("=?utf-8?q?Gr=C3=BC=C3=9Fe?= :;", "Gr\u{fc}\u{df}e :;"),
            ("", ""),
            ("   ", ""),
            ("Dana <d\u{1}@example.org>", "Dana <d\u{1}@example.org>"),
            ("Anna Beispiel <anna@example.org>", "Anna Beispiel <anna@example.org>"),
            // Read only in part: the whole header, never half of it.
            ("a@x.example, <b\u{1}@y.example>", "a@x.example, <b\u{1}@y.example>"),
            ("<b\u{1}@y.example>, a@x.example", "<b\u{1}@y.example>, a@x.example"),
            ("a@x.example, b@y.example", "a@x.example, b@y.example"),
        ];
        for (written, shown) in cases {
            for field in ["From", "To"] {
                let raw = format!("{field}: {written}\r\nSubject: x\r\n\r\nbody\r\n");
                let parsed = parse_message(raw.as_bytes()).expect("parses");
                let name = if field == "From" { mail_parser::HeaderName::From } else { mail_parser::HeaderName::To };
                assert_eq!(shown_addresses(&parsed, name), *shown, "{field}: {written:?}");
                if field == "From" {
                    assert_eq!(envelope_headers(raw.as_bytes()).from, *shown, "envelope {written:?}");
                }
            }
        }
        // A header that is missing: nothing.
        let parsed = parse_message(b"Subject: x\r\n\r\nbody\r\n").expect("parses");
        assert_eq!(shown_addresses(&parsed, mail_parser::HeaderName::To), "");
    }

    #[test]
    fn parses_rfc2047_headers_bodies_and_attachments() {
        let parsed = parse_message(SAMPLE).expect("parses");
        assert_eq!(header_text(&parsed, mail_parser::HeaderName::Subject), "Gr\u{00fc}\u{00df}e");
        assert_eq!(
            address_text(parsed.headers().value(mail_parser::HeaderName::From).and_then(|h| h.as_address())),
            "Anna Beispiel <anna@example.org>"
        );
        assert_eq!(parsed.body_text(0).as_deref(), Some("Hallo Welt"));
        let atts: Vec<_> = attachment_parts(&parsed);
        assert_eq!(atts.len(), 1);
        assert_eq!(atts[0].attachment_name(), Some("doc.pdf"));
    }

    /// The text of a message is its plain-text part, or none (finding
    /// 2026-10-09): for an HTML-only mail the shared mail core makes the text
    /// from the markup, the same on both shells and without what the message
    /// hides. mail-parser's own conversion — one line, hidden parts included —
    /// must not reach the frontend as if the sender had written it.
    #[test]
    fn reports_a_plain_text_body_only_where_the_message_has_one() {
        let html_only = b"From: a@example.org\r\nSubject: Rechnung\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<div style=\"display:none\">Vorschau</div><p>Hallo</p><p>Welt</p>\r\n";
        let parsed = parse_message(html_only).expect("parses");
        assert_eq!(plain_text_body(&parsed), None);
        assert!(parsed.body_html(0).expect("html part").contains("<p>Hallo</p>"));
        // What the frontend used to receive as the text of this message.
        assert!(parsed.body_text(0).expect("converted").contains("Vorschau"));

        let both = b"MIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=B\r\n\r\n--B\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHallo Welt\r\n--B\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hallo <b>Welt</b></p>\r\n--B--\r\n";
        let parsed = parse_message(both).expect("parses");
        assert_eq!(plain_text_body(&parsed).as_deref(), Some("Hallo Welt"));

        assert_eq!(plain_text_body(&parse_message(SAMPLE).expect("parses")).as_deref(), Some("Hallo Welt"));

        // An 8-bit body in a charset that is not UTF-8 arrives as its text.
        let latin1 = b"MIME-Version: 1.0\r\nContent-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: 8bit\r\n\r\nGr\xfc\xdfe aus M\xfcnchen.\r\n";
        let parsed = parse_message(latin1).expect("parses");
        assert_eq!(plain_text_body(&parsed).as_deref().map(str::trim_end), Some("Gr\u{00fc}\u{00df}e aus M\u{00fc}nchen."));
    }

    /// One fixture, one expected string, on both sides of the IPC: the same
    /// bytes and the same base64 stand in `rawFetchContract.test.ts`, where the
    /// phone's socket client and Microsoft Graph have to produce it too. The
    /// bytes are a mail no text decoder leaves alone — UTF-8, a lone Latin-1
    /// byte, a NUL and a bare line feed.
    #[test]
    fn raw_message_is_standard_base64_of_the_untouched_bytes() {
        let raw = b"Subject: Gr\xc3\xbc\xc3\x9fe\r\n\r\nM\xfcnchen \x00 \xff\n";
        assert_eq!(raw_message_base64(raw), "U3ViamVjdDogR3LDvMOfZQ0KDQpN/G5jaGVuIAAg/wo=");
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(raw_message_base64(raw)).expect("decodes"), raw);
    }

    /// The parser's own reading of a quoted-printable body, or none where it
    /// reports the body as malformed.
    fn parser_quoted_printable(body: &[u8]) -> Option<Vec<u8>> {
        let mut raw = b"Content-Type: application/octet-stream\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n".to_vec();
        raw.extend_from_slice(body);
        let parsed = parse_message(&raw).expect("parses");
        let (bytes, problems) = parsed.root_part().decoded_checked();
        problems.is_empty().then(|| bytes.into_owned())
    }

    fn fetched_bytes(found: &FetchedAttachment) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode(&found.content_base64).unwrap()
    }

    /// A message with three files: a PDF, and the same Latin-1 text twice — once
    /// as the bytes themselves, once in quoted-printable.
    fn three_files(csv_encoding: &str, csv_body: &[u8]) -> Vec<u8> {
        let mut raw = Vec::new();
        raw.extend_from_slice(b"From: anna@example.org\r\nSubject: Dateien\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=B\r\n\r\n");
        raw.extend_from_slice(b"--B\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSiehe Anhang.\r\n");
        raw.extend_from_slice(b"--B\r\nContent-Type: application/pdf; name=a.pdf\r\nContent-Disposition: attachment; filename=a.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0=\r\n");
        raw.extend_from_slice(b"--B\r\nContent-Type: text/csv; charset=iso-8859-1; name=liste.csv\r\nContent-Disposition: attachment; filename=liste.csv\r\nContent-Transfer-Encoding: ");
        raw.extend_from_slice(csv_encoding.as_bytes());
        raw.extend_from_slice(b"\r\n\r\n");
        raw.extend_from_slice(csv_body);
        raw.extend_from_slice(b"\r\n--B\r\nContent-Type: image/png\r\nContent-Disposition: attachment; filename=b.png\r\nContent-Transfer-Encoding: base64\r\n\r\nAAECA//+\r\n--B--\r\n");
        raw
    }

    /// "Größe;Müller" + CRLF + "1;ä", written in ISO-8859-1.
    const LATIN1_CSV: &[u8] = b"Gr\xf6\xdfe;M\xfcller\r\n1;\xe4";

    #[test]
    fn hands_out_the_named_attachments_from_one_parse() {
        let raw = three_files("8bit", LATIN1_CSV);
        // In the order asked, each once; the index the message does not have is
        // absent and does not cost the others.
        let found = attachment_contents(&raw, &[2, 0, 2, 7]).unwrap();
        assert_eq!(found.iter().map(|f| f.index).collect::<Vec<_>>(), vec![2, 0]);
        assert_eq!(fetched_bytes(&found[0]), vec![0, 1, 2, 3, 255, 254]);
        assert_eq!(fetched_bytes(&found[1]), b"%PDF-");
        assert!(attachment_contents(&raw, &[]).unwrap().is_empty());
        assert!(attachment_contents(b"", &[0]).is_err());
    }

    #[test]
    fn a_text_attachment_keeps_the_bytes_it_was_attached_with() {
        // The parser reads a text part as text and hands it out decoded to
        // UTF-8. A file is its bytes: a CSV in Latin-1 must leave as Latin-1,
        // whichever transfer encoding it travelled in.
        let cases: [(&str, &[u8]); 3] = [
            ("8bit", LATIN1_CSV),
            ("quoted-printable", b"Gr=F6=DFe;M=FCller\r\n1;=E4"),
            ("base64", b"R3L232U7TfxsbGVyDQox\r\nO+Q="),
        ];
        for (encoding, body) in cases {
            let raw = three_files(encoding, body);
            // What the parser itself offers is NOT these bytes — the reason
            // this function exists, held here so it stays true.
            let parsed = parse_message(&raw).unwrap();
            let as_parsed = part_contents(&attachment_parts(&parsed)[1]);
            assert_ne!(as_parsed, LATIN1_CSV, "{encoding}: the parser already hands out the file's own bytes");

            let found = attachment_contents(&raw, &[1]).unwrap();
            assert_eq!(fetched_bytes(&found[0]), LATIN1_CSV, "{encoding}");
        }
    }

    #[test]
    fn quoted_printable_is_read_as_the_parser_reads_it_where_it_is_well_formed() {
        // Soft line breaks, blanks the transport added at a line's end, a blank
        // that was encoded to survive there, both kinds of line end, lower-case
        // digits: on all of it the two readers agree.
        let bodies: [&[u8]; 6] = [
            b"Gr=F6=DFe;M=FCller\r\n1;=E4",
            b"eine lange Zei=\r\nle ohne Umbruch",
            b"am Ende Leerzeichen   \r\nund eins, das bleibt=20\r\n",
            b"weich mit Leerzeichen dahinter=  \r\nweiter",
            b"nur LF\nzweite=3D=3d\n",
            b"",
        ];
        for body in bodies {
            let strict = parser_quoted_printable(body);
            assert_eq!(Some(quoted_printable_bytes(body)), strict, "{:?}", String::from_utf8_lossy(body));
        }
        assert_eq!(quoted_printable_bytes(b"a=\r\nb"), b"ab");
        assert_eq!(quoted_printable_bytes(b"x  \r\ny=20\r\n"), b"x\r\ny \r\n");
    }

    #[test]
    fn a_stray_equals_sign_does_not_cost_a_text_attachment_its_bytes() {
        // Not every generator encodes `=`. The strict reader gives such a part
        // up, and the file was then handed out as the parser's UTF-8 reading —
        // another file, and nothing said so.
        let sloppy: [(&[u8], &[u8]); 4] = [
            (b"a=b;Gr=F6=DFe", b"a=b;Gr\xf6\xdfe"),
            (b"x==F6", b"x=\xf6"),
            (b"Summe=4;=E4", b"Summe=4;\xe4"),
            (b"=Zz=F6", b"=Zz\xf6"),
        ];
        for (body, bytes) in sloppy {
            assert!(parser_quoted_printable(body).is_none(), "{:?} is well-formed after all", String::from_utf8_lossy(body));
            assert_eq!(quoted_printable_bytes(body), bytes, "{:?}", String::from_utf8_lossy(body));
        }
        // Cut off in the middle of an escape: what stands there stays. (The
        // strict reader drops it without a word, so no comparison here.)
        assert_eq!(quoted_printable_bytes(b"am Ende=4"), b"am Ende=4");
        assert_eq!(quoted_printable_bytes(b"am Ende="), b"am Ende");
        // End to end: the Latin-1 list with one `=` nobody encoded.
        let raw = three_files("quoted-printable", b"Gr=F6=DFe;M=FCller\r\na=b;=E4");
        let found = attachment_contents(&raw, &[1]).unwrap();
        assert_eq!(fetched_bytes(&found[0]), b"Gr\xf6\xdfe;M\xfcller\r\na=b;\xe4");
    }

    #[test]
    fn a_single_attachment_is_the_same_bytes_as_in_the_batch() {
        let raw = three_files("8bit", LATIN1_CSV);
        let one = attachment_contents(&raw, &[1]).unwrap().pop().map(|f| f.content_base64);
        let all = attachment_contents(&raw, &[0, 1, 2]).unwrap();
        assert_eq!(one.as_deref(), Some(all[1].content_base64.as_str()));
    }

    const PDF_PART: &[u8] = b"--bnd\r\nContent-Type: application/pdf; name=\"rechnung.pdf\"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename=\"rechnung.pdf\"\r\n\r\nAAECA//+\r\n";

    /// The message `imapClient.test.ts` builds as `mixed`: `parts`, and a PDF
    /// behind them.
    fn mixed(parts: &[u8]) -> Vec<u8> {
        let mut raw = Vec::new();
        raw.extend_from_slice(b"From: Anna Beispiel <anna@example.org>\r\nSubject: Reise\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"bnd\"\r\n\r\n");
        raw.extend_from_slice(parts);
        raw.extend_from_slice(PDF_PART);
        raw.extend_from_slice(b"--bnd--\r\n");
        raw
    }

    /// The file of the message `imapClient.test.ts` builds as `withFile` — the
    /// text, a file of type `mime` whose base64 body is `data`, and the PDF —
    /// as the frontend receives it. The text and the PDF beside it have to be
    /// what they are, whatever the file's body is.
    fn file_of(mime: &str, data: &[u8]) -> Vec<u8> {
        let mut parts = Vec::new();
        parts.extend_from_slice(b"--bnd\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\nHallo Marco,\r\n");
        parts.extend_from_slice(format!("--bnd\r\nContent-Type: {mime}; name=\"datei.bin\"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename=\"datei.bin\"\r\n\r\n").as_bytes());
        parts.extend_from_slice(data);
        parts.extend_from_slice(b"\r\n");
        let raw = mixed(&parts);
        let written = String::from_utf8_lossy(data);
        let parsed = parse_message(&raw).expect("parses");
        assert_eq!(plain_text_body(&parsed).as_deref(), Some("Hallo Marco,"), "{written:?}");
        let found = attachment_contents(&raw, &[0, 1]).unwrap();
        assert_eq!(found.len(), 2, "{written:?}");
        assert_eq!(fetched_bytes(&found[1]), vec![0, 1, 2, 3, 255, 254], "{written:?}");
        fetched_bytes(&found[0])
    }

    fn subject_of(word: &str) -> String {
        let raw = format!("From: a@example.org\r\nSubject: {word}\r\n\r\nText\r\n");
        header_text(&parse_message(raw.as_bytes()).expect("parses"), mail_parser::HeaderName::Subject)
    }

    /// "Grüße aus München." as the text of a message in base64, the second
    /// line ending in `last_line`.
    fn base64_text(last_line: &str) -> Vec<u8> {
        format!("From: a@example.org\r\nSubject: Reise\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\nR3LDvMOfZQ==\r\n{last_line}\r\n").into_bytes()
    }

    /// What a `=` inside base64 means is one reading on both shells (finding
    /// 2026-10-12): it ends a group, and the reading goes on behind it. A
    /// generator that pads every line on its own, or joins two encodings into
    /// one, writes that. The rows are the ones `imapClient.test.ts` holds for
    /// the phone's reader, which threw on most of them — on every `=` that is
    /// not exactly the padding its length asks for, and on a single character
    /// left over — and lost the whole message with it.
    #[test]
    fn base64_with_padding_inside_is_read_whole() {
        let rows: [(&[u8], &[u8]); 24] = [
            (b"SGVsbG8=\r\nV2VsdA==", b"HelloWelt"),
            (b"SGVsbG8=V2VsdA==", b"HelloWelt"),
            // One `=` short, and the padding as the rule wants it.
            (b"QQ=", b"A"),
            (b"QUJDRA=", b"ABCD"),
            (b"QUJDREU==", b"ABCDE"),
            // A `=` that has no group to end.
            (b"QUJD=", b"ABC"),
            (b"QUJD====", b"ABC"),
            (b"=", b""),
            (b"====", b""),
            (b"", b""),
            // A single character is six bits and no byte, in front of `=` and at
            // the end. (mail-parser 0.11 made the start of a byte of it in front
            // of `=`, `@` here; 1.0 reads it as no byte, and so do the other two
            // readers now.)
            (b"Q=", b""),
            (b"QUJDR", b"ABC"),
            // A last group without its padding is read (0.11 dropped it).
            (b"QUJDRA", b"ABCD"),
            (b"QUJDREU", b"ABCDE"),
            (b"SGVsbG8=V2VsdA", b"HelloWelt"),
            // Whatever is no base64 is passed over (RFC 2045, 6.8) - 0.11 gave the
            // whole part up at any but a blank, a tab, a line break or one hyphen.
            (b"QUJD RUZH", b"ABCEFG"),
            (b"QUJD\tRUZH", b"ABCEFG"),
            (b"QUJD\r\n\r\nRUZH", b"ABCEFG"),
            (b"QUJD-RUZH", b"ABCEFG"),
            (b"QUJD*RUZH", b"ABCEFG"),
            (b"QUJD--RUZH", b"ABCEFG"),
            (b"QUJD.RUZH", b"ABCEFG"),
            (b"QUJD\x0bRUZH", b"ABCEFG"),
            (b"QUJDRU\xe4ZH", b"ABCEFG"),
        ];
        for (data, file) in rows {
            let written = String::from_utf8_lossy(data);
            // A file that is not text is the parser's own reading; a text file
            // is read here (`attachment_bytes`). The same bytes either way.
            assert_eq!(file_of("application/octet-stream", data), file, "{written:?}");
            assert_eq!(file_of("text/csv", data), file, "as a text file: {written:?}");
        }
    }

    /// The same reading in the text of a message and in a word of a header,
    /// with the messages `imapClient.test.ts` holds for the phone's reader.
    #[test]
    fn padding_inside_base64_is_read_in_the_text_and_in_a_header() {
        // Every line encoded and padded on its own.
        let single = base64_text("IGF1cyBNw7xuY2hlbi4=");
        assert_eq!(plain_text_body(&parse_message(&single).expect("parses")).as_deref(), Some("Grüße aus München."));

        let both = b"From: a@example.org\r\nSubject: Reise\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=\"alt\"\r\n\r\n--alt\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\nR3LDvMOfZQ==\r\nIGF1cyBNw7xuY2hlbi4=\r\n--alt\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\nPHA+R3LDvMOfZQ==\r\nIGF1cyBNw7xuY2hlbi48L3A+\r\n--alt--\r\n";
        let parsed = parse_message(both).expect("parses");
        assert_eq!(plain_text_body(&parsed).as_deref(), Some("Grüße aus München."));
        assert_eq!(parsed.body_html(0).as_deref(), Some("<p>Grüße aus München.</p>"));

        // One `=` short, and a `=` inside the word.
        assert_eq!(subject_of("=?utf-8?B?R3LDvMOfZQ=?="), "Grüße");
        assert_eq!(subject_of("=?utf-8?B?R3LD=vMOfZQ==?="), "Grüße");
    }

    /// A text file is the bytes it was attached with, also where its base64 is
    /// padded line by line (finding 2026-10-12). The strict decoder this used
    /// to be refused such a body, and the file left as the parser's UTF-8
    /// reading of it: "Köln" in Latin-1 became another file.
    #[test]
    fn a_text_attachment_with_padding_inside_its_base64_keeps_its_bytes() {
        // "K\xf6" and "ln", each encoded and padded on its own.
        let raw = three_files("base64", b"S/Y=\r\nbG4=");
        let parsed = parse_message(&raw).unwrap();
        // What the parser offers for this part: its text, in UTF-8.
        assert_eq!(part_contents(&attachment_parts(&parsed)[1]), "Köln".as_bytes());
        let found = attachment_contents(&raw, &[1]).unwrap();
        assert_eq!(fetched_bytes(&found[0]), b"K\xf6ln");
    }

    /// Base64 the rule does not allow, in the text of a message and in a word of
    /// a header, read as the phone's reader reads it (`imapClient.test.ts`
    /// holds the same messages). mail-parser 0.11 dropped a last group without
    /// its padding and gave the whole part up at a character that is no
    /// base64; 1.0 reads on, so the text is the text and the file a file.
    #[test]
    fn base64_without_padding_or_with_a_foreign_character_is_read() {
        let unpadded = base64_text("IGF1cyBNw7xuY2hlbi4");
        assert_eq!(plain_text_body(&parse_message(&unpadded).expect("parses")).as_deref(), Some("Grüße aus München."));
        assert_eq!(subject_of("=?utf-8?B?R3LDvMOfZQ?="), "Grüße");
        // The text of a message with a character that is no base64 is its text,
        // not a file without a name.
        let raw = mixed(b"--bnd\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\nR3LDvMOfZQ==\r\n*IGF1cyBNw7xuY2hlbi4=\r\n");
        let parsed = parse_message(&raw).expect("parses");
        assert_eq!(plain_text_body(&parsed).as_deref(), Some("Grüße aus München."));
        assert_eq!(attachment_parts(&parsed).into_iter().map(|part| part.attachment_name()).collect::<Vec<_>>(), vec![Some("rechnung.pdf")]);
    }

    /// Where this parser reads less than the phone's reader: in an encoded
    /// word of a header a character that is no base64 - a hyphen too, which
    /// the parser passes over in a body - leaves the word as it was written;
    /// the phone passes it over (`imapClient.test.ts`). It no longer reaches
    /// the reader: the subject and the names it shows are read on the shared
    /// side from the lines as sent (`hands_the_shown_head_lines_on_as_sent`,
    /// Fehlerliste 0.9.0 C7). Held so that a parser update that reads these
    /// words is seen.
    #[test]
    fn what_the_parser_gives_up_in_base64() {
        assert_eq!(subject_of("=?utf-8?B?R3LDvMOf*ZQ==?="), "=?utf-8?B?R3LDvMOf*ZQ==?=");
        assert_eq!(subject_of("=?utf-8?B?R3LD-vMOfZQ==?="), "=?utf-8?B?R3LD-vMOfZQ==?=");
    }

    /// ONE rule of what is a file of a message (Fehlerliste 0.9.0 C6): the
    /// example messages the phone's parser is held to as well
    /// (`imapAttachmentRule.test.ts`), out of the same file.
    #[test]
    fn one_rule_of_what_is_a_file() {
        let fixtures: serde_json::Value = serde_json::from_str(include_str!("../../../../packages/ui/src/mail/net/attachmentRule.fixtures.json")).expect("fixtures");
        let cases = fixtures["cases"].as_array().expect("cases");
        assert!(cases.len() > 8);
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let raw = case["raw"].as_str().unwrap().as_bytes();
            let message = message_from_raw(raw, 1, None).expect(name);
            let listed: Vec<(String, String)> = message.attachments.iter().map(|file| (file.name.clone(), file.mime.clone())).collect();
            let expected: Vec<(String, String)> = case["files"].as_array().unwrap().iter().map(|file| (file["name"].as_str().unwrap().to_string(), file["mime"].as_str().unwrap().to_string())).collect();
            assert_eq!(listed, expected, "{name}");
            // Each listed file has its bytes, as many as the list says.
            let indexes: Vec<usize> = (0..listed.len()).collect();
            let fetched = attachment_contents(raw, &indexes).expect(name);
            assert_eq!(fetched.len(), listed.len(), "{name}");
            for (file, found) in message.attachments.iter().zip(&fetched) {
                assert_eq!(fetched_bytes(found).len(), file.size, "{name}: {}", file.name);
            }
        }
    }

    /// What the shared side reads a head from (Fehlerliste 0.9.0 C7): the
    /// SUBJECT, FROM and TO lines as sent, folds included, nothing of the body
    /// and no other field — for the word above that the parser leaves written,
    /// the phone's reader reads it (`imapClient.test.ts`).
    #[test]
    fn hands_the_shown_head_lines_on_as_sent() {
        let raw = b"From: =?utf-8?B?QW5uYQ==?= <a@example.org>\r\nTo: b@example.org,\r\n c@example.org\r\nSubject: =?utf-8?B?R3LD-vMOfZQ==?=\r\nX-Subject: no\r\nDate: Mon, 20 Jul 2026 10:00:00 +0200\r\n\r\nSubject: in the body\r\n";
        let lines = "From: =?utf-8?B?QW5uYQ==?= <a@example.org>\r\nTo: b@example.org,\r\n c@example.org\r\nSubject: =?utf-8?B?R3LD-vMOfZQ==?=\r\n";
        assert_eq!(String::from_utf8_lossy(&shown_head_lines(raw)), lines);
        let message = message_from_raw(raw, 1, None).expect("parses");
        let decoded = base64::engine::general_purpose::STANDARD.decode(message.head_lines).expect("base64");
        assert_eq!(String::from_utf8_lossy(&decoded), lines);
        // A header block as a FETCH returns it ends without a body.
        assert_eq!(String::from_utf8_lossy(&shown_head_lines(b"Subject: Hallo\r\nContent-Type: text/plain\r\n")), "Subject: Hallo\r\n");
    }

    /// A blank before the colon is read as mail-parser and the phone's `parseHeaders` read it (`From : x`), so a
    /// From written twice that way reaches the web view twice and gives no mailbox there, as on the phone; a field
    /// whose name only starts the same (`From-X:`, `Tox:`) is not one of them. A line of blanks only does not end
    /// the head, as it does not on the phone (`splitHeaders`).
    #[test]
    fn hands_on_a_field_with_a_blank_before_its_colon_and_reads_past_a_line_of_blanks() {
        let raw = b"From : first@x.example\r\nFrom-X: no\r\nTox: no\r\nFrom\t: second@y.example\r\n \r\nTo: me@example.org\r\n\r\nTo: in the body\r\n";
        let lines = "From : first@x.example\r\nFrom\t: second@y.example\r\n \r\nTo: me@example.org\r\n";
        assert_eq!(String::from_utf8_lossy(&shown_head_lines(raw)), lines);
    }

    /// A line of blanks in the head is folding white space, as on the phone: the fields after it stay fields and are
    /// not shown as text (review mail-reply-to-2, G4). mail-parser 1.0.5 reads so by itself, measured against the
    /// forms of review mail-antwort-nachzug-3 (F4): this holds it there through an update.
    #[test]
    fn reads_the_head_on_past_a_line_of_blanks() {
        for blanks in [" ", "\t", " \t "] {
            let raw = format!("From: Ada <ada@example.org>\r\n{blanks}\r\nReply-To: list@lists.example\r\nSubject: Hello\r\n\r\nBody text\r\n");
            let message = message_from_raw(raw.as_bytes(), 1, None).unwrap();
            assert_eq!(message.subject, "Hello", "{blanks:?}");
            let text = message.text.as_deref().unwrap_or("");
            assert!(!text.contains("Reply-To"), "{blanks:?}: {text}");
            assert!(text.contains("Body text"), "{blanks:?}");
        }
        let bare = message_from_raw(b"From: a@x.example\n \t \nReply-To: list@lists.example\nSubject: Hello\n\nBody\n", 1, None).unwrap();
        assert_eq!(bare.subject, "Hello");
        assert!(bare.text.as_deref().unwrap_or("").contains("Body"));
    }

    /// The shared cases (`headLinesCases.json`): what this filter hands on for each raw head. `replyTo.test.ts` in
    /// both shells reads exactly these lines with the desktop's reader and the raw head with the phone's, so a field
    /// this filter drops (a blank or a tab before the colon, review mail-reply-to-2 G1) shows as a disagreement there.
    #[test]
    fn hands_on_the_head_lines_of_every_shared_case() {
        let doc: serde_json::Value = serde_json::from_str(include_str!("../../../../packages/ui/src/mail/headLinesCases.json")).unwrap();
        let cases = doc["cases"].as_array().unwrap();
        assert!(cases.len() >= 6);
        for case in cases {
            let raw = case["raw"].as_str().unwrap();
            let got = String::from_utf8_lossy(&shown_head_lines(raw.as_bytes())).to_string();
            assert_eq!(got, case["lines"].as_str().unwrap(), "case {}", case["id"]);
        }
    }

    /// REPLY-TO goes along as FROM does, whatever its form: in any case, folded, with an encoded comma, as a group,
    /// with an unreadable mailbox, and twice written as twice — the web view reads every one of them with the
    /// phone's reader (`replyTo.test.ts`), and a field written twice gives it no mailbox. mail-parser's reading of
    /// Reply-To is not used.
    #[test]
    fn hands_reply_to_on_as_sent_in_every_form() {
        for reply_to in [
            "Reply-To: \"Liste, Plainva\" <list@example.org>, b@example.org\r\n",
            "reply-to: list@example.org\r\n",
            "REPLY-TO: =?UTF-8?Q?a=40evil.example=2C?= <real@example.org>\r\n",
            "Reply-To: Team: a@x.example,\r\n b@y.example;\r\n",
            "Reply-To: <a\u{1}@x.example>, list@lists.example\r\n",
            "Reply-To: first@x.example\r\nReply-To: second@y.example\r\n",
        ] {
            let raw = format!("From: Ada <ada@example.org>\r\n{reply_to}X-Reply-To: no@example.org\r\nSubject: s\r\n\r\nReply-To: in the body\r\n");
            let lines = format!("From: Ada <ada@example.org>\r\n{reply_to}Subject: s\r\n");
            assert_eq!(String::from_utf8_lossy(&shown_head_lines(raw.as_bytes())), lines, "{reply_to:?}");
            let message = message_from_raw(raw.as_bytes(), 1, None).expect("parses");
            let decoded = base64::engine::general_purpose::STANDARD.decode(message.head_lines).expect("base64");
            assert_eq!(String::from_utf8_lossy(&decoded), lines, "{reply_to:?}");
        }
    }

    /// The reply reads its recipients out of these lines (`mailboxesOfHead` in `mailClient.ts`), so they are never
    /// cut: a cut line could leave the start of an address (`evil@y.o` of `evil@y.org`) that a server takes. A To of
    /// 400 mailboxes over 400 folded lines, and a FROM and a TO written twice, go on whole (the shared side then
    /// reads the twice-written field as none, `fieldMailboxes`).
    #[test]
    fn hands_the_head_lines_on_whole_however_long() {
        let to: Vec<String> = (0..400).map(|i| format!("\"Name, {i}\" <person{i}@example.org>")).collect();
        let lines = format!("From: a@example.org\r\nTo: {}\r\nfrom: b@example.org\r\nTO: c@example.org\r\nSubject: x\r\n", to.join(",\r\n "));
        let raw = format!("{lines}Date: Mon, 20 Jul 2026 10:00:00 +0200\r\n\r\nbody\r\n");
        assert_eq!(String::from_utf8_lossy(&shown_head_lines(raw.as_bytes())), lines);
    }

    /// A part needs no header lines (RFC 2046, 5.1): it begins with the empty
    /// line then, and is plain text from its first line - outside a
    /// multipart/digest (`a_digest_part_without_a_type_is_an_enclosed_message`).
    /// The phone's reader took the first paragraph of such a part for its
    /// header (finding 2026-10-12); these are the parts `imapClient.test.ts`
    /// holds for it.
    #[test]
    fn a_part_without_header_lines_is_text_from_its_first_line() {
        let text_of = |part: &str| {
            let raw = mixed(format!("--bnd\r\n{part}\r\n").as_bytes());
            let parsed = parse_message(&raw).expect("parses");
            assert_eq!(attachment_parts(&parsed).into_iter().map(|file| file.attachment_name()).collect::<Vec<_>>(), vec![Some("rechnung.pdf")], "{part:?}");
            plain_text_body(&parsed)
        };
        assert_eq!(text_of("\r\nErster Absatz.\r\n\r\nZweiter Absatz.").as_deref(), Some("Erster Absatz.\r\n\r\nZweiter Absatz."));
        assert_eq!(text_of("\r\nNur eine Zeile.").as_deref(), Some("Nur eine Zeile."));
        // A first line that looks like a header line is text behind the empty line.
        assert_eq!(text_of("\r\nHinweis: das ist Text.\r\n\r\nZweiter Absatz.").as_deref(), Some("Hinweis: das ist Text.\r\n\r\nZweiter Absatz."));
        // Only ONE empty line ends the header lines; further ones are the text's own.
        assert_eq!(text_of("\r\n\r\n\r\nErster Absatz.").as_deref(), Some("\r\n\r\nErster Absatz."));
        // A part that is nothing but the empty line is an empty text.
        assert_eq!(plain_text_body(&parse_message(&mixed(b"--bnd\r\n\r\n")).expect("parses")).as_deref(), Some(""));

        // Written with bare line feeds.
        let bare = b"Subject: Reise\nContent-Type: multipart/mixed; boundary=\"bnd\"\n\n--bnd\n\nErster Absatz.\n\nZweiter Absatz.\n--bnd--\n";
        assert_eq!(plain_text_body(&parse_message(bare).expect("parses")).as_deref(), Some("Erster Absatz.\n\nZweiter Absatz."));

        // As the plain version next to an HTML one.
        let both = b"Subject: Reise\r\nContent-Type: multipart/alternative; boundary=\"alt\"\r\n\r\n--alt\r\n\r\nErster Absatz.\r\n\r\nZweiter Absatz.\r\n--alt\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Erster Absatz.</p><p>Zweiter Absatz.</p>\r\n--alt--\r\n";
        let parsed = parse_message(both).expect("parses");
        assert_eq!(plain_text_body(&parsed).as_deref(), Some("Erster Absatz.\r\n\r\nZweiter Absatz."));
        assert_eq!(parsed.body_html(0).as_deref(), Some("<p>Erster Absatz.</p><p>Zweiter Absatz.</p>"));

        // A whole message without header lines.
        let headerless = b"\r\nErster Absatz.\r\n\r\nZweiter Absatz.\r\n";
        assert_eq!(plain_text_body(&parse_message(headerless).expect("parses")).as_deref(), Some("Erster Absatz.\r\n\r\nZweiter Absatz.\r\n"));
    }

    /// An empty line between a delimiter and the header lines of a part — a
    /// generator's mistake — leaves the part without a header by the rule: the
    /// lines behind it are its text, and a file behind it is no file of the
    /// message. The phone's reader took such lines for the header by accident
    /// and reads them as this parser does now; `imapClient.test.ts` holds the
    /// same two messages for it.
    #[test]
    fn header_lines_behind_the_empty_line_are_the_parts_text() {
        let versions = b"Subject: Reise\r\nContent-Type: multipart/alternative; boundary=\"sl\"\r\n\r\n--sl\r\n\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nGr=C3=BC=C3=9Fe\r\n--sl\r\n\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hallo</p>\r\n--sl--\r\n";
        let parsed = parse_message(versions).expect("parses");
        assert_eq!(
            plain_text_body(&parsed).as_deref(),
            Some("Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nGr=C3=BC=C3=9Fe")
        );
        // A file behind such a line is text as well, and no file of the message.
        let file = b"Subject: Reise\r\nContent-Type: multipart/mixed; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHallo Marco,\r\n--b\r\n\r\nContent-Type: application/pdf; name=\"a.pdf\"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename=\"a.pdf\"\r\n\r\nAAECA//+\r\n--b--\r\n";
        let parsed = parse_message(file).expect("parses");
        assert_eq!(plain_text_body(&parsed).as_deref(), Some("Hallo Marco,"));
        assert_eq!(attachment_parts(&parsed).len(), 0);
    }

    /// In a multipart/digest a part that names no type of its own is an
    /// enclosed message (RFC 2046, 5.1.5): this parser has no text for the
    /// digest and lists the enclosed messages as files, of the type they are.
    /// The phone's reader reads it so since open-items plan 3.78 no. 13;
    /// `imapClient.test.ts` holds the same message for it.
    #[test]
    fn a_digest_part_without_a_type_is_an_enclosed_message() {
        let digest = b"Subject: Reise\r\nContent-Type: multipart/digest; boundary=\"dg\"\r\n\r\n--dg\r\n\r\nFrom: anna@example.org\r\nSubject: Erste\r\n\r\nText der ersten.\r\n--dg\r\n\r\nFrom: ben@example.org\r\nSubject: Zweite\r\n\r\nText der zweiten.\r\n--dg--\r\n";
        let parsed = parse_message(digest).expect("parses");
        assert_eq!(plain_text_body(&parsed), None);
        assert_eq!(attachment_parts(&parsed).len(), 2);
        let message = message_from_raw(digest, 1, None).expect("parses");
        assert_eq!((message.text, message.html), (None, None));
        assert_eq!(message.attachments.iter().map(|file| file.mime.as_str()).collect::<Vec<_>>(), vec!["message/rfc822", "message/rfc822"]);
        let files = attachment_contents(digest, &[0]).expect("reads");
        assert_eq!(fetched_bytes(&files[0]), b"From: anna@example.org\r\nSubject: Erste\r\n\r\nText der ersten.".to_vec());
    }

    /// Past one of mail-parser's header limits (1.0.6) the message says it was not read in full (`head_limit`): one
    /// test for each limit, and one just under it that reads all and says nothing. Fields past a limit show empty,
    /// never with a value put in their place; files whose part lost its head are missing (review sec-0-9-11-1, F1).
    #[test]
    fn a_message_past_a_header_limit_says_it_was_not_read_in_full() {
        let files = "--b\r\nContent-Type: text/plain\r\n\r\nhello\r\n--b\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=x.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nUERG\r\n--b--\r\n";
        let multipart = |head: &str| format!("From: f@example.org\r\nSubject: s\r\n{head}Content-Type: multipart/mixed; boundary=b\r\n\r\n{files}");
        let read = |raw: &str| message_from_raw(raw.as_bytes(), 1, None).expect("parses");
        let json = |message: &MailMessage| serde_json::to_value(message).unwrap().get("headLimit").cloned();
        let to_of = |bytes: usize| {
            let mut to = String::from("To: ");
            while to.len() < bytes { to.push_str("a@example.org, "); }
            to + "z@example.org\r\n"
        };
        let chosen = |to: String| format!("Subject: s\r\nFrom: f@example.org\r\n{to}Date: Thu, 24 Dec 2026 10:00:00 +0000\r\nMessage-ID: <m@x>\r\nReferences: <r1@x> <r2@x>\r\nList-Unsubscribe: <mailto:u@x>\r\n\r\nbody\r\n");

        // 1 MiB a header block: a To of 1.2 MB takes itself and the fields after it; they show empty.
        let over = read(&chosen(to_of(1_200_000)));
        assert!(over.head_limit);
        assert_eq!(json(&over), Some(serde_json::Value::Bool(true)));
        assert_eq!((over.subject.as_str(), over.from.as_str(), over.to.as_str()), ("s", "f@example.org", ""));
        assert_eq!((over.date_ts, over.provider_message_id.as_deref(), over.list_unsubscribe.as_deref()), (0, None, None));
        // Where a reply goes still comes from the rule's own lines, which hold From and Reply-To past the limit; a
        // reply goes, without the thread ids mail-parser skipped.
        let with_reply_to = read(&chosen(to_of(1_200_000)).replacen("Subject: s\r\n", "Subject: s\r\nReply-To: list@example.org\r\n", 1));
        assert!(with_reply_to.head_limit);
        let lines = String::from_utf8(base64::engine::general_purpose::STANDARD.decode(&with_reply_to.head_lines).unwrap()).unwrap();
        assert!(lines.contains("From: f@example.org\r\n") && lines.contains("Reply-To: list@example.org\r\n"), "{}", &lines[..80]);
        let under = read(&chosen(to_of(1_000_000)));
        assert!(!under.head_limit);
        assert_eq!(json(&under), None);
        assert!(under.to.starts_with("a@example.org"));
        assert_ne!(under.date_ts, 0);
        assert_eq!(under.provider_message_id.as_deref(), Some("m@x"));
        // ... and its Content-Type past 1 MiB of other fields: the file is missing.
        let padding = |bytes: usize| format!("X-Pad: {}\r\n", "a".repeat(50)).repeat(bytes / 58);
        let lost = read(&multipart(&padding(1_100_000)));
        assert!(lost.head_limit);
        assert!(lost.attachments.is_empty());
        let kept = read(&multipart(&padding(1_000_000)));
        assert!(!kept.head_limit);
        assert_eq!(kept.attachments.len(), 1);

        // 65 536 fields in the message.
        let many = read(&multipart(&"X: 1\r\n".repeat(70_000)));
        assert!(many.head_limit);
        assert!(many.attachments.is_empty());
        let fewer = read(&multipart(&"X: 1\r\n".repeat(65_000)));
        assert!(!fewer.head_limit);
        assert_eq!(fewer.attachments.len(), 1);

        // 262 144 values in the message (here addresses).
        let values = |n: usize| format!("To: {}b\r\n", "a,".repeat(n));
        let flood = read(&multipart(&values(270_000)));
        assert!(flood.head_limit);
        assert!(flood.attachments.is_empty());
        let short = read(&multipart(&values(250_000)));
        assert!(!short.head_limit);
        assert_eq!(short.attachments.len(), 1);

        // An ordinary message says nothing.
        let ordinary = read(&multipart("To: Ada <ada@example.org>\r\n"));
        assert!(!ordinary.head_limit);
        assert_eq!(json(&ordinary), None);
    }

    /// Only the header limits set `head_limit` (review mail-kopf-grenzen-1, F1): not another problem mail-parser
    /// marks (an open boundary, a head without its blank line), and not the limit on parts alone (`LIMIT_REACHED`,
    /// 10 000 parts; F8). A header limit in an enclosed message counts as in any other part.
    #[test]
    fn only_a_header_limit_says_a_message_was_not_read_in_full() {
        let flagged = |raw: &str, flag: mail_parser::PartFlags| parse_message(raw.as_bytes()).expect("parses").parts().any(|part| part.flags().contains(flag));
        let problems = |raw: &str| parse_message(raw.as_bytes()).expect("parses").parts().any(|part| part.has_problems());
        let read = |raw: &str| message_from_raw(raw.as_bytes(), 1, None).expect("parses");

        // No closing boundary, and a part head without its blank line: other problems, no notice.
        let open = "From: f@example.org\r\nSubject: s\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nhello\r\n";
        let headless = "From: f@example.org\r\nSubject: s\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n--b--\r\n";
        for raw in [open, headless] {
            assert!(problems(raw), "{raw}");
            assert!(!flagged(raw, mail_parser::PartFlags::HEADER_LIMIT));
            assert!(!read(raw).head_limit, "{raw}");
        }

        // An enclosed message whose own head is past 1 MiB: the outer head is whole, the notice still comes.
        let pad = format!("X-Pad: {}\r\n", "a".repeat(50)).repeat(1_100_000 / 58);
        let nested = format!("From: f@example.org\r\nSubject: s\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nhello\r\n--b\r\nContent-Type: message/rfc822\r\n\r\nFrom: inner@example.org\r\n{pad}Subject: inner\r\n\r\ninner body\r\n--b--\r\n");
        let enclosed = read(&nested);
        assert!(enclosed.head_limit);
        assert_eq!((enclosed.subject.as_str(), enclosed.from.as_str()), ("s", "f@example.org"));
        let small = nested.replace(&pad, "X-Pad: a\r\n");
        assert!(!read(&small).head_limit);

        // 10 050 parts: mail-parser stops at 10 000 and marks LIMIT_REACHED, which is no header limit.
        let parts = "--b\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=x.bin\r\n\r\nx\r\n".repeat(10_050);
        let many = format!("From: f@example.org\r\nSubject: s\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n{parts}--b--\r\n");
        assert!(flagged(&many, mail_parser::PartFlags::LIMIT_REACHED));
        assert!(!read(&many).head_limit);
    }

    /// A message has HTML only where it has an HTML part (open-items plan
    /// 3.76): a plain-text mail reaches the reader's text view, where its
    /// addresses are links and its blanks stay. mail-parser made markup out of
    /// the text — a `<br/>` for each line break — and the reader showed that.
    /// `imapClient.test.ts` holds the same messages for the phone's reader.
    #[test]
    fn a_plain_text_message_has_no_html() {
        let plain = b"Subject: Reise\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHallo,\r\n\r\n  eingerueckt:  https://nordlicht.example/r?id=1\r\n";
        let message = message_from_raw(plain, 1, None).expect("parses");
        assert_eq!(message.text.as_deref(), Some("Hallo,\r\n\r\n  eingerueckt:  https://nordlicht.example/r?id=1\r\n"));
        assert_eq!(message.html, None);
        // Without any MIME header line, the same.
        assert_eq!(message_from_raw(b"Subject: Reise\r\n\r\nNur Text.\r\n", 1, None).expect("parses").html, None);

        // An empty text first, the HTML behind it: the HTML is the message's,
        // not the empty text made into markup.
        let mixed = b"Subject: Reise\r\nContent-Type: multipart/mixed; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hallo Marco,</p>\r\n--b--\r\n";
        let message = message_from_raw(mixed, 1, None).expect("parses");
        assert_eq!(message.text.as_deref(), Some(""));
        assert_eq!(message.html.as_deref(), Some("<p>Hallo Marco,</p>"));

        // Both versions: the HTML version.
        let both = b"Subject: Reise\r\nContent-Type: multipart/alternative; boundary=\"a\"\r\n\r\n--a\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHallo\r\n--a\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hallo</p>\r\n--a--\r\n";
        assert_eq!(message_from_raw(both, 1, None).expect("parses").html.as_deref(), Some("<p>Hallo</p>"));
    }

    /// A message of one part in another text type is shown as its text
    /// (open-items plan 3.78 no. 12): mail-parser lists such a part as an
    /// attachment, so the message opened with no text and one file named
    /// "attachment" (on the phone: empty). `imapClient.test.ts` holds the same
    /// messages for the phone's reader.
    #[test]
    fn a_message_of_one_part_in_another_text_type_is_its_text() {
        let words = "# Reise\r\n\r\nGr\u{00fc}\u{00df}e aus M\u{00fc}nchen.\r\n";
        for kind in ["text/markdown; charset=utf-8", "text/x-patch", "text/enriched", "text", "text/plain charset=utf-8", "", "TEXT/Markdown"] {
            let raw = format!("Subject: Reise\r\nContent-Type: {kind}\r\n\r\n{words}");
            let message = message_from_raw(raw.as_bytes(), 1, None).expect("parses");
            assert_eq!((kind, message.text.as_deref(), message.html.as_deref(), message.attachments.len()), (kind, Some(words), None, 0));
        }
        // In base64 too.
        let encoded = format!(
            "Subject: Reise\r\nContent-Type: text/markdown; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n",
            base64::engine::general_purpose::STANDARD.encode(words)
        );
        assert_eq!(message_from_raw(encoded.as_bytes(), 1, None).expect("parses").text.as_deref(), Some(words));
        // Attached as a file, it is a file and no text.
        let attached = format!("Subject: Reise\r\nContent-Type: text/markdown; name=\"reise.md\"\r\nContent-Disposition: attachment; filename=\"reise.md\"\r\n\r\n{words}");
        let message = message_from_raw(attached.as_bytes(), 1, None).expect("parses");
        assert_eq!(message.text, None);
        assert_eq!(message.attachments.iter().map(|file| file.name.as_str()).collect::<Vec<_>>(), vec!["reise.md"]);
        // Data is no text: an invitation, a contact card, a file.
        for kind in ["text/calendar; method=REQUEST", "text/vcard", "application/pdf"] {
            let raw = format!("Subject: Reise\r\nContent-Type: {kind}\r\n\r\nBEGIN:X\r\n");
            assert_eq!((kind, message_from_raw(raw.as_bytes(), 1, None).expect("parses").text), (kind, None));
        }
        // Inside a multipart a part with an empty Content-Type is plain text.
        let empty = b"Subject: Reise\r\nContent-Type: multipart/mixed; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: \r\n\r\nHallo Marco,\r\n--b--\r\n";
        assert_eq!(message_from_raw(empty, 1, None).expect("parses").text.as_deref(), Some("Hallo Marco,"));
    }

    /// The old reading of the date, the thread ids and the unsubscribe ways (mail-parser over the whole head),
    /// before mail-kopf-feldname read them out of the rule's lines (`head_fields`).
    fn old_head_fields(raw: &[u8]) -> [String; 7] {
        let Some(m) = mail_parser::MessageParser::default().parse(raw) else { return Default::default() };
        [
            m.date().map(|d| d.to_timestamp() * 1000).unwrap_or(0).to_string(),
            format!("{:?}", m.message_id()),
            format!("{:?}", first_message_id(&m, mail_parser::HeaderName::MessageId)),
            format!("{:?}", first_message_id(&m, mail_parser::HeaderName::InReplyTo)),
            format!("{:?}", message_id_list(&m, mail_parser::HeaderName::References)),
            format!("{:?}", raw_header(&m, "List-Unsubscribe")),
            format!("{:?}", raw_header(&m, "List-Unsubscribe-Post")),
        ]
    }

    fn new_head_fields(raw: &[u8]) -> [String; 7] {
        let h = head_fields(raw);
        [
            h.date_ts.to_string(),
            format!("{:?}", h.message_id),
            format!("{:?}", h.first_message_id),
            format!("{:?}", h.in_reply_to),
            format!("{:?}", h.references),
            format!("{:?}", h.list_unsubscribe),
            format!("{:?}", h.list_unsubscribe_post),
        ]
    }

    /// mail-kopf-feldname, second commit: on ordinary heads the desktop reads the date, the thread ids and the
    /// unsubscribe ways out of the rule's lines exactly as it read them out of the whole head: every date form
    /// (RFC 5322, obsolete forms with zone names, two-digit years, comments, no weekday, no seconds), folded
    /// References with many ids, ids without angle brackets, List-Unsubscribe with several ways and folds. The
    /// only deviations are the fields written twice, where the old reading took the last line for the date, the
    /// Message-ID, In-Reply-To and References (the unsubscribe ways took the first): they are pinned here, each
    /// one, and now read the first line, as the phone does.
    #[test]
    fn reads_date_ids_and_unsubscribe_as_before_on_ordinary_heads() {
        let dates = [
            "Mon, 21 Dec 2026 10:15:30 +0100",
            "21 Dec 2026 10:15:30 +0100",
            "Mon, 21 Dec 2026 10:15 +0100",
            "Mon, 21 Dec 26 10:15:30 +0100",
            "Mon, 21 Dec 96 10:15:30 +0100",
            "Mon, 21 Dec 2026 10:15:30 GMT",
            "Mon, 21 Dec 2026 10:15:30 UT",
            "Mon, 21 Dec 2026 10:15:30 EST",
            "Mon, 21 Dec 2026 10:15:30 PDT",
            "Mon, 21 Dec 2026 10:15:30 Z",
            "Mon, 21 Dec 2026 10:15:30 -0000",
            "Mon, 21 Dec 2026 10:15:30 +0100 (CET)",
            "Mon, 21 Dec 2026 10:15:30 +0100 (Mitteleurop\u{e4}ische Zeit)",
            "Mon (Montag), 21 Dec 2026 10:15:30 +0100",
            "Mon,  1 Dec 2026  9:05:03 +0100",
            "Mon, 21 Dec 2026\r\n 10:15:30 +0100",
            "Mon, 21 Dec 2026 10:15:30.123 +0100",
            "2026-12-21T10:15:30+01:00",
            "Montag, 21. Dezember 2026",
            "",
        ];
        let ids = [
            "<a@x.org>",
            "a@x.org",
            "<a@x.org> (comment)",
            "  <a.b+c@x-y.example>  ",
            "<\"quoted id\"@x.org>",
            "<a@[127.0.0.1]>",
            "<a@x.org> <b@y.org>",
            "",
        ];
        let references = [
            "<a@x.org> <b@y.org> <c@z.org>",
            "<a@x.org>\r\n\t<b@y.org>\r\n <c@z.org>",
            "<a@x.org><b@y.org>",
            "a@x.org b@y.org",
            "<a@x.org>, <b@y.org>",
            "<a@x.org> (old) <b@y.org>",
        ];
        let many: String = (0..60).map(|i| format!("<id{i}@many.example>")).collect::<Vec<_>>().join("\r\n ");
        let unsubscribe = [
            "<mailto:bye@list.example?subject=unsubscribe>, <https://list.example/u/1>",
            "<https://list.example/u/1>,\r\n\t<mailto:bye@list.example>",
            "  <https://list.example/u/1>  ",
            "<https://list.example/u/1> (click)",
            "<mailto:a@x.org>, <mailto:b@y.org>, <https://c.example/u?x=1&y=2>",
            "https://list.example/u/1",
            "",
        ];
        let mut heads: Vec<String> = Vec::new();
        for date in dates {
            heads.push(format!("From: a@x.org\r\nSubject: s\r\nDate: {date}\r\nMessage-ID: <m@x.org>\r\n"));
        }
        for id in ids {
            heads.push(format!("From: a@x.org\r\nMessage-ID: {id}\r\nIn-Reply-To: {id}\r\nReferences: {id}\r\n"));
        }
        for r in references.iter().map(|r| r.to_string()).chain([many]) {
            heads.push(format!("From: a@x.org\r\nIn-Reply-To: <b@y.org>\r\nReferences: {r}\r\nSubject: Re: s\r\n"));
        }
        for u in unsubscribe {
            heads.push(format!("From: news@x.org\r\nList-Unsubscribe: {u}\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\nDate: Mon, 21 Dec 2026 10:15:30 +0100\r\n"));
        }
        // Every field in one head, in another case, with LF line ends, and with a body behind it.
        heads.push("from: a@x.org\r\ndate: Mon, 21 Dec 2026 10:15:30 +0100\r\nmessage-id: <m@x.org>\r\nreferences: <a@x.org>\r\nlist-unsubscribe: <https://u.example>\r\n".to_string());
        heads.push("From: a@x.org\nDate: Mon, 21 Dec 2026 10:15:30 +0100\nMessage-ID: <m@x.org>\nReferences: <a@x.org>\n <b@y.org>\n".to_string());
        let mut checked = 0;
        for head in &heads {
            for end in ["\r\n", "\r\nText\r\n"] {
                let raw = format!("{head}{end}");
                assert_eq!(new_head_fields(raw.as_bytes()), old_head_fields(raw.as_bytes()), "{raw:?}");
                checked += 1;
            }
        }
        assert_eq!(checked, 88, "every head with both ends");
        // The deviations: every field written twice. Each is pinned, the old reading and the new.
        let twice = concat!(
            "From: a@x.org\r\n",
            "Date: Mon, 21 Dec 2026 10:15:30 +0100\r\nDate: Tue, 22 Dec 2026 10:15:30 +0100\r\n",
            "Message-ID: <first@x.org>\r\nMessage-ID: <last@x.org>\r\n",
            "In-Reply-To: <r1@x.org>\r\nIn-Reply-To: <r2@x.org>\r\n",
            "References: <f1@x.org>\r\nReferences: <f2@x.org>\r\n",
            "List-Unsubscribe: <https://one.example>\r\nList-Unsubscribe: <https://two.example>\r\n",
            "List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\nList-Unsubscribe-Post: x=y\r\n",
            "\r\n"
        );
        let shown = |a: [String; 7]| a.join(" | ");
        assert_eq!(shown(old_head_fields(twice.as_bytes())), concat!(
            "1797930930000 | Some(\"last@x.org\") | Some(\"last@x.org\") | Some(\"r2@x.org\") | Some(\"f2@x.org\")",
            " | Some(\"<https://one.example>\") | Some(\"List-Unsubscribe=One-Click\")"
        ));
        assert_eq!(shown(new_head_fields(twice.as_bytes())), concat!(
            "1797844530000 | Some(\"first@x.org\") | Some(\"first@x.org\") | Some(\"r1@x.org\") | Some(\"f1@x.org\")",
            " | Some(\"<https://one.example>\") | Some(\"List-Unsubscribe=One-Click\")"
        ));
    }

    /// P9.1: the thread headers of an envelope, read out of the header block the
    /// FETCH returns. Two traps are pinned here.
    #[test]
    fn reads_thread_headers_from_a_header_block() {
        // A folded References header with three ids — the realistic shape.
        let raw = concat!(
            "Subject: Re: Angebot\r\n",
            "From: Ada <ada@example.com>\r\n",
            "Message-ID: <c@z.org>\r\n",
            "In-Reply-To: <b@y.org>\r\n",
            "References: <a@x.org>\r\n\t<b@y.org>\r\n",
            "\r\n"
        );
        let parsed = mail_parser::MessageParser::default().parse(raw.as_bytes()).unwrap();

        // mail-parser strips the angle brackets. The shared TypeScript
        // normaliser accepts both forms, which is what lets the two platforms
        // agree — see threading.test.ts.
        assert_eq!(
            first_message_id(&parsed, mail_parser::HeaderName::MessageId),
            Some("c@z.org".to_string())
        );
        assert_eq!(
            first_message_id(&parsed, mail_parser::HeaderName::InReplyTo),
            Some("b@y.org".to_string())
        );
        // Trap: `HeaderValue::as_text()` answers with the LAST entry of a list,
        // so reading References that way would keep exactly one id and lose the
        // chain. `as_text_list` keeps all of them, in order.
        assert_eq!(
            message_id_list(&parsed, mail_parser::HeaderName::References),
            Some("a@x.org b@y.org".to_string())
        );
    }

    #[test]
    fn thread_headers_are_absent_when_the_message_has_none() {
        // A conversation starter has no In-Reply-To and no References. Empty
        // strings here would later read as "has an id", and a row whose id is
        // empty would match every other row without one.
        let raw = "Subject: Angebot\r\nFrom: Ada <ada@example.com>\r\n\r\n";
        let parsed = mail_parser::MessageParser::default().parse(raw.as_bytes()).unwrap();
        assert_eq!(first_message_id(&parsed, mail_parser::HeaderName::MessageId), None);
        assert_eq!(first_message_id(&parsed, mail_parser::HeaderName::InReplyTo), None);
        assert_eq!(message_id_list(&parsed, mail_parser::HeaderName::References), None);
    }

    /// Everything the reader receives from one message, and the bytes of each
    /// file it lists (base64, as `mail_fetch_attachments` hands them out), as
    /// one JSON value — the shape the pinned readings below are written in.
    fn read_out(raw: &[u8]) -> serde_json::Value {
        let message = message_from_raw(raw, 7, Some(3)).expect("parses");
        let indexes: Vec<usize> = message.attachments.iter().map(|a| a.index).collect();
        let files: Vec<String> = attachment_contents(raw, &indexes).unwrap().into_iter().map(|f| f.content_base64).collect();
        let mut value = serde_json::to_value(&message).unwrap();
        value["files"] = serde_json::json!(files);
        // The head lines are the bytes as sent (`hands_the_shown_head_lines_on_as_sent`), not a reading to pin.
        let lines = value.as_object_mut().unwrap().remove("headLines").expect("head lines");
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(lines.as_str().unwrap()).unwrap(), shown_head_lines(raw));
        value
    }

    /// A newsletter as the big senders build it: a plain and an HTML version
    /// (the HTML with an inline picture), a file with an RFC 2231 name, a
    /// forwarded message, encoded words in the subject and in names, a group
    /// in the recipients and the RFC 2369/8058 unsubscribe fields.
    const NEWSLETTER: &[u8] = b"From: \"Beispiel, Anna\" <anna@example.org>\r\n\
To: =?iso-8859-1?q?J=F6rg_M=FCller?= <joerg@example.org>, ben@example.org, Team: carla@example.org, \"Dora D.\" <dora@example.org>;\r\n\
Subject: =?utf-8?q?Gr=C3=BC=C3=9Fe?= aus\r\n =?iso-8859-1?b?TfxuY2hlbg==?= und =?utf-8?b?5pel5pys?=\r\n\
Date: Tue, 21 Jul 2026 09:30:00 +0200\r\n\
Message-ID: <news-1@example.org>\r\n\
List-Unsubscribe: <https://example.org/u?id=1>, <mailto:unsub@example.org?subject=stop>\r\n\
List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n\
MIME-Version: 1.0\r\n\
Content-Type: multipart/mixed; boundary=\"mix\"\r\n\
\r\n\
--mix\r\n\
Content-Type: multipart/alternative; boundary=\"alt\"\r\n\
\r\n\
--alt\r\n\
Content-Type: text/plain; charset=utf-8\r\n\
Content-Transfer-Encoding: quoted-printable\r\n\
\r\n\
Hallo J=C3=B6rg,=0D=0Aeine lange Zei=\r\nle.\r\n\
--alt\r\n\
Content-Type: multipart/related; boundary=\"rel\"\r\n\
\r\n\
--rel\r\n\
Content-Type: text/html; charset=utf-8\r\n\
\r\n\
<p>Hallo J\xc3\xb6rg,</p><img src=\"cid:logo\">\r\n\
--rel\r\n\
Content-Type: image/png\r\n\
Content-ID: <logo>\r\n\
Content-Disposition: inline; filename=\"logo.png\"\r\n\
Content-Transfer-Encoding: base64\r\n\
\r\n\
iVBORw==\r\n\
--rel--\r\n\
--alt--\r\n\
--mix\r\n\
Content-Type: application/pdf\r\n\
Content-Disposition: attachment; filename*=utf-8''Gr%C3%BC%C3%9Fe%20Liste.pdf\r\n\
Content-Transfer-Encoding: base64\r\n\
\r\n\
JVBERi0=\r\n\
--mix\r\n\
Content-Type: message/rfc822\r\n\
\r\n\
From: ben@example.org\r\n\
Subject: Weitergeleitet\r\n\
\r\n\
Der Text der weitergeleiteten.\r\n\
--mix--\r\n";

    /// What the reader receives from the newsletter - as mail-parser 0.11 read
    /// it, and 1.0 reads it the same. `List-Unsubscribe` is the field as the
    /// sender wrote it: it used to be absent, because the parser reads that
    /// field as an address list and `raw_header` asked for text (finding
    /// 2026-10-29).
    #[test]
    fn reads_a_newsletter_as_pinned() {
        assert_eq!(
            read_out(NEWSLETTER),
            serde_json::json!({
                "uid": 7,
                "uidValidity": 3,
                "subject": "Grüße aus München und 日本",
                "from": "Beispiel, Anna <anna@example.org>",
                "to": "Jörg Müller <joerg@example.org>, ben@example.org, carla@example.org, Dora D. <dora@example.org>",
                "dateTs": 1_784_619_000_000_i64,
                "text": "Hallo Jörg,\r\neine lange Zeile.",
                "html": "<p>Hallo Jörg,</p><img src=\"cid:logo\">",
                "providerMessageId": "news-1@example.org",
                "listUnsubscribe": "<https://example.org/u?id=1>, <mailto:unsub@example.org?subject=stop>",
                "listUnsubscribePost": "List-Unsubscribe=One-Click",
                "attachments": [
                    { "index": 0, "name": "logo.png", "mime": "image/png", "size": 4 },
                    { "index": 1, "name": "Grüße Liste.pdf", "mime": "application/pdf", "size": 5 },
                    { "index": 2, "name": "attachment", "mime": "message/rfc822", "size": 80 },
                ],
                "files": [
                    "iVBORw==",
                    "JVBERi0=",
                    "RnJvbTogYmVuQGV4YW1wbGUub3JnDQpTdWJqZWN0OiBXZWl0ZXJnZWxlaXRldA0KDQpEZXIgVGV4dCBkZXIgd2VpdGVyZ2VsZWl0ZXRlbi4=",
                ],
            })
        );
    }

    /// An HTML-only mail in Latin-1, quoted-printable, with no file.
    const HTML_LATIN1: &[u8] = b"From: =?ISO-8859-1?Q?B=E4cker?= <baecker@example.org>\r\nTo: <marco@example.org>\r\nSubject: =?ISO-8859-1?Q?Br=F6tchen?=\r\nDate: 21 Jul 2026 07:00:00 -0000\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=ISO-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<p>Fr=FChst=FCck</p>\r\n";

    /// A mail without MIME header lines, without a subject and with a group
    /// that names nobody as its recipients.
    const BARE: &[u8] = b"From: anna@example.org\r\nTo: undisclosed-recipients:;\r\nSubject:\r\nDate: Wed, 22 Jul 2026 12:00:00 +0000\r\n\r\nNur Text.\r\n";

    /// Files with a name only in the type, with no name at all, an inline
    /// calendar and a text file.
    const UNNAMED_FILES: &[u8] = b"From: anna@example.org\r\nSubject: Dateien\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nSiehe unten.\r\n--b\r\nContent-Type: image/jpeg; name=\"foto.jpg\"\r\nContent-Transfer-Encoding: base64\r\n\r\n/9j/\r\n--b\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\n\r\nAAEC\r\n--b\r\nContent-Type: text/calendar; method=REQUEST; charset=utf-8\r\n\r\nBEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n--b\r\nContent-Type: text/plain; charset=utf-8; name=notiz.txt\r\nContent-Disposition: attachment\r\n\r\nNotiz\r\n--b--\r\n";

    /// How Outlook builds a mail with pictures in its text: multipart/related
    /// around the alternative.
    const OUTLOOK_RELATED: &[u8] = b"From: Ben <ben@example.org>\r\nTo: anna@example.org; carla@example.org\r\nSubject: Bild\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=r; type=\"multipart/alternative\"\r\n\r\n--r\r\nContent-Type: multipart/alternative; boundary=a\r\n\r\n--a\r\nContent-Type: text/plain; charset=us-ascii\r\n\r\nSiehe Bild.\r\n--a\r\nContent-Type: text/html; charset=us-ascii\r\n\r\n<p>Siehe <img src=\"cid:image001.png@01DA\"></p>\r\n--a--\r\n--r\r\nContent-Type: image/png; name=\"image001.png\"\r\nContent-Description: image001.png\r\nContent-Disposition: inline; filename=\"image001.png\"; size=4\r\nContent-ID: <image001.png@01DA>\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw==\r\n--r--\r\n";

    /// What the reader receives from the other shapes - as mail-parser 0.11
    /// read them, and 1.0 reads them the same; `html` is only an HTML part
    /// the message has (open-items plan 3.76). Behind the picture of
    /// `UNNAMED_FILES` lies the one place 1.0 would read them otherwise:
    /// `a_picture_the_body_would_show_is_still_a_file`.
    #[test]
    fn reads_the_other_shapes_as_pinned() {
        assert_eq!(
            read_out(HTML_LATIN1),
            serde_json::json!({
                "uid": 7, "uidValidity": 3,
                "subject": "Brötchen", "from": "Bäcker <baecker@example.org>", "to": "marco@example.org",
                "dateTs": 1_784_617_200_000_i64,
                "text": null, "html": "<p>Frühstück</p>\r\n",
                "attachments": [], "files": [],
            })
        );
        assert_eq!(
            read_out(BARE),
            serde_json::json!({
                "uid": 7, "uidValidity": 3,
                // An empty group is shown as written, as the phone shows it.
                "subject": "", "from": "anna@example.org", "to": "undisclosed-recipients:;",
                "dateTs": 1_784_721_600_000_i64,
                "text": "Nur Text.\r\n", "html": null,
                "attachments": [], "files": [],
            })
        );
        assert_eq!(
            read_out(UNNAMED_FILES),
            serde_json::json!({
                "uid": 7, "uidValidity": 3,
                "subject": "Dateien", "from": "anna@example.org", "to": "",
                "dateTs": 0,
                "text": "Siehe unten.", "html": null,
                "attachments": [
                    { "index": 0, "name": "foto.jpg", "mime": "image/jpeg", "size": 3 },
                    { "index": 1, "name": "attachment", "mime": "application/octet-stream", "size": 3 },
                    { "index": 2, "name": "attachment", "mime": "text/calendar", "size": 30 },
                    { "index": 3, "name": "notiz.txt", "mime": "text/plain", "size": 5 },
                ],
                "files": ["/9j/", "AAEC", "QkVHSU46VkNBTEVOREFSDQpFTkQ6VkNBTEVOREFS", "Tm90aXo="],
            })
        );
        assert_eq!(
            read_out(OUTLOOK_RELATED),
            serde_json::json!({
                "uid": 7, "uidValidity": 3,
                "subject": "Bild", "from": "Ben <ben@example.org>", "to": "anna@example.org, carla@example.org",
                "dateTs": 0,
                "text": "Siehe Bild.", "html": "<p>Siehe <img src=\"cid:image001.png@01DA\"></p>",
                "attachments": [{ "index": 0, "name": "image001.png", "mime": "image/png", "size": 4 }],
                "files": ["iVBORw=="],
            })
        );
    }

    /// Sammelplan § 3.78 Nr. 11: the lists of an IMAP mailbox take the body's
    /// first bytes along, with the header lines that say how they are written —
    /// the phone's request, read by the phone's reader on the TypeScript side.
    #[test]
    fn envelope_lists_take_the_opening_bytes_along() {
        let items = envelope_fetch_items();
        assert!(items.contains("BODY.PEEK[TEXT]<0.1024>"), "{items}");
        assert!(items.contains("CONTENT-TYPE CONTENT-TRANSFER-ENCODING)]"), "{items}");
        // The answer to that request is read as the body's text, partial origin and all.
        let answer = b"* 3 FETCH (UID 7 BODY[TEXT]<0> {14}\r\nGr=C3=BC=C3=9F)\r\n";
        let (_, response) = imap_proto::parse_response(answer).expect("parses");
        let imap_proto::Response::Fetch(_, attributes) = response else { panic!("not a fetch") };
        let text = attributes.iter().find_map(|a| match a {
            imap_proto::types::AttributeValue::BodySection {
                section: Some(imap_proto::types::SectionPath::Full(imap_proto::types::MessageSection::Text)),
                data: Some(body),
                ..
            } => Some(body.to_vec()),
            _ => None,
        });
        assert_eq!(text.as_deref(), Some(&b"Gr=C3=BC=C3=9F"[..]));
    }

    #[test]
    fn keeps_only_the_header_lines_that_say_how_a_body_is_written() {
        let block = b"From: a@example.org\r\nContent-Type: text/plain;\r\n charset=utf-8\r\nSubject: Hi\r\ncontent-transfer-encoding: quoted-printable\r\n\r\n";
        assert_eq!(
            String::from_utf8_lossy(&body_form_lines(block)),
            "Content-Type: text/plain;\r\n charset=utf-8\r\ncontent-transfer-encoding: quoted-printable\r\n"
        );
        assert!(body_form_lines(b"From: a@example.org\r\n\r\n").is_empty());
    }

    #[test]
    fn reads_envelope_headers_as_pinned() {
        let blocks: [&[u8]; 4] = [
            b"From: =?iso-8859-1?q?J=F6rg?= <joerg@example.org>\r\nSubject: =?utf-8?B?R3LDvMOfZQ==?=\r\n =?utf-8?B?IGF1cyBNw7xuY2hlbg==?=\r\nDate: Tue, 21 Jul 2026 09:30:00 +0200\r\nMessage-ID: <m1@example.org>\r\nIn-Reply-To: <m0@example.org> <older@example.org>\r\nReferences: <a@example.org> <b@example.org>\r\n\r\n",
            b"From: Team: anna@example.org, ben@example.org;\r\nSubject: Gruppe\r\n\r\n",
            b"\r\n",
            b"",
        ];
        let expected = [
            EnvelopeHeaders {
                subject: "Grüße aus München".into(),
                from: "Jörg <joerg@example.org>".into(),
                message_id: Some("m1@example.org".into()),
                in_reply_to: Some("m0@example.org".into()),
                references: Some("a@example.org b@example.org".into()),
            },
            EnvelopeHeaders { subject: "Gruppe".into(), from: "anna@example.org, ben@example.org".into(), ..EnvelopeHeaders::default() },
            EnvelopeHeaders::default(),
            EnvelopeHeaders::default(),
        ];
        for (block, expected) in blocks.into_iter().zip(expected) {
            assert_eq!(envelope_headers(block), expected, "{:?}", String::from_utf8_lossy(block));
        }
    }

    /// A message with a text, `picture` (a part's header lines and its base64
    /// body) and the PDF behind them, in a multipart/mixed.
    fn with_picture(picture: &str) -> Vec<u8> {
        mixed(format!("--bnd\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSiehe Foto.\r\n--bnd\r\n{picture}\r\n\r\n/9j/\r\n").as_bytes())
    }

    /// A picture the message would show in its body is still one of its files
    /// (mail-parser 1.0, point 1 of the port). 1.0 lists attachments by RFC
    /// 8621 and leaves out an image of a multipart/mixed that has a file name
    /// and no Content-Disposition, or is marked `inline` - Apple Mail attaches
    /// a photo that way. The reader shows the HTML, not such a part: it would
    /// be in no list, not saved, not forwarded. 0.11 listed it, and so does
    /// the phone's reader where it has a name (`imapClient.test.ts`).
    #[test]
    fn a_picture_the_body_would_show_is_still_a_file() {
        let pictures = [
            ("Content-Type: image/jpeg; name=\"foto.jpg\"\r\nContent-Transfer-Encoding: base64", "foto.jpg"),
            ("Content-Type: image/jpeg; name=\"IMG_0001.jpeg\"\r\nContent-Disposition: inline; filename=\"IMG_0001.jpeg\"\r\nContent-Transfer-Encoding: base64", "IMG_0001.jpeg"),
            ("Content-Type: image/jpeg\r\nContent-Transfer-Encoding: base64", "attachment"),
        ];
        for (picture, name) in pictures {
            let raw = with_picture(picture);
            let parsed = parse_message(&raw).expect("parses");
            // What 1.0 itself lists: the PDF alone - the reason `attachment_parts` exists.
            assert_eq!(parsed.attachments().map(|part| part.attachment_name()).collect::<Vec<_>>(), vec![Some("rechnung.pdf")], "{picture:?}");
            let message = message_from_raw(&raw, 7, None).expect("parses");
            assert_eq!(message.text.as_deref(), Some("Siehe Foto."), "{picture:?}");
            assert_eq!(
                message.attachments.iter().map(|file| (file.index, file.name.as_str(), file.mime.as_str())).collect::<Vec<_>>(),
                vec![(0, name, "image/jpeg"), (1, "rechnung.pdf", "application/pdf")],
                "{picture:?}"
            );
            // Its number reads its bytes, and the PDF's number the PDF.
            let found = attachment_contents(&raw, &[0, 1]).unwrap();
            assert_eq!(fetched_bytes(&found[0]), [0xff, 0xd8, 0xff], "{picture:?}");
            assert_eq!(fetched_bytes(&found[1]), [0, 1, 2, 3, 255, 254], "{picture:?}");
        }
        // The text the reader shows is no file, wherever it lies.
        let parsed = parse_message(SAMPLE).expect("parses");
        assert_eq!(attachment_parts(&parsed).iter().map(|part| part.attachment_name()).collect::<Vec<_>>(), vec![Some("doc.pdf")]);
    }

    /// `List-Unsubscribe` reaches the reader as the sender wrote it, a folded
    /// field unfolded with one blank where the line broke - as the phone's
    /// reader hands it on (`parseHeaders` in `net/mime.ts`); the shared core
    /// reads the routes out of it (`parseUnsubscribe`).
    #[test]
    fn reads_the_unsubscribe_fields_as_written() {
        let raw = b"From: news@example.org\r\nSubject: Neu\r\nList-Unsubscribe:  <mailto:bye@list.example?subject=unsubscribe>,\r\n\t<https://list.example/u/1>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n\r\nText\r\n";
        let message = message_from_raw(raw, 7, None).expect("parses");
        assert_eq!(message.list_unsubscribe.as_deref(), Some("<mailto:bye@list.example?subject=unsubscribe>, <https://list.example/u/1>"));
        assert_eq!(message.list_unsubscribe_post.as_deref(), Some("List-Unsubscribe=One-Click"));
        // A field that is there but blank, and none at all, are no route.
        let blank = message_from_raw(b"Subject: Neu\r\nList-Unsubscribe:  \r\n\r\nText\r\n", 7, None).expect("parses");
        assert_eq!(blank.list_unsubscribe, None);
        assert_eq!(message_from_raw(b"Subject: Neu\r\n\r\nText\r\n", 7, None).expect("parses").list_unsubscribe, None);
    }

    /// mail-parser 1.0.5: a mailbox whose address holds a control character (a bare CR, a NUL) has neither an
    /// address nor a display name, and stays in the list. Plainva reads such a sender without a panic and shows
    /// the header as written, as the phone does (`shown_addresses`): the envelope of the list and the message of
    /// the reader carry the same text, and a list with another mailbox is shown whole, never half. A bare CR makes
    /// the field uncertain since mail-kopf-feldname: no sender is shown.
    #[test]
    fn a_sender_with_a_control_character_is_shown_as_written_and_nothing_throws() {
        let forms: [(&str, &[u8]); 3] = [
            ("bare CR", b"From: a@b.example\r@c.example\r\nSubject: s\r\n\r\nText\r\n"),
            ("NUL", b"From: \"Eve\" <a\0@b.example>\r\nSubject: s\r\n\r\nText\r\n"),
            ("NUL, bare", b"From: a\0@b.example\r\nSubject: s\r\n\r\nText\r\n"),
        ];
        for (label, raw) in forms {
            let parsed = parse_message(raw).expect(label);
            let list = parsed.headers().value(mail_parser::HeaderName::From).and_then(|h| h.as_address()).expect(label);
            let mailboxes: Vec<_> = list.mailboxes().collect();
            assert_eq!(mailboxes.len(), 1, "{label}: the invalid mailbox stays in the list");
            assert_eq!(mailboxes[0].address(), None, "{label}");
            assert_eq!(mailboxes[0].name(), None, "{label}");
            let written = written_text(&parsed, "From").expect(label);
            assert!(written.contains("@b.example"), "{label}: {written:?}");
            // A carriage return inside the line is a line end to some readers (mail-parser reads the address after
            // it as the field's), so that sender is uncertain and none is shown (mail-kopf-feldname).
            let shown = if raw.windows(2).any(|w| w[0] == b'\r' && w[1] != b'\n') { String::new() } else { written };
            assert_eq!(envelope_headers(raw).from, shown, "{label}: the list row");
            let message = message_from_raw(raw, 7, None).expect(label);
            assert_eq!(message.from, shown, "{label}: the reader");
            assert_eq!(message.subject, "s", "{label}: the rest of the header still reads");
        }
        // Next to a valid mailbox, the whole header as written, wherever the invalid one stands: no mailbox of it
        // goes unseen.
        for to in [
            "ok@x.example, a\0@y.example",
            "a\0@y.example, ok@x.example",
            "\"Ann\" <ann@x.example>, a\0@y.example, bob@x.example",
            "a\0@y.example, b\0@y.example",
        ] {
            let raw = format!("From: ok@x.example\r\nTo: {to}\r\nSubject: s\r\n\r\nText\r\n");
            assert_eq!(message_from_raw(raw.as_bytes(), 7, None).expect("parses").to, to, "{to:?}");
        }
    }
}

/// The list without `UID SEARCH ALL` (plan `mail-abruf`, part 2), against a
/// played server that keeps to RFC 3501 §7.4.1 (an expunge is told only where
/// the protocol allows it) and RFC 2180 §4.1 (a message another client
/// expunged is refused, answered from cache, or left out). The oracle is the
/// old way, `page_the_old_way`, on the same mailbox.
#[cfg(test)]
mod list_page_tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::VecDeque;
    use std::io::{Read, Write};
    use std::rc::Rc;

    #[derive(Clone)]
    struct Msg {
        id: u64,
        uid: u32,
        seen: bool,
    }

    #[derive(Clone, Copy, PartialEq)]
    enum ExpungedFetch {
        No,
        Data,
        Omit,
    }

    struct Server {
        uid_validity: u32,
        uid_next: u32,
        next_id: u64,
        messages: Vec<Msg>,
        expunged_fetch: ExpungedFetch,
        /// A server that breaks RFC 3501 §7.4.1 and tells of an expunge in any answer.
        expunge_anytime: bool,
        /// A message a FETCH by sequence number leaves out, though it is there.
        hidden_by_sequence: Option<u64>,
        /// A message only the boundary search's `FETCH (UID)` by sequence number leaves out.
        hidden_from_uid_look: Option<u64>,
        /// A server that moved its numbers without telling: a FETCH of the page by sequence number answers
        /// number n with the message that stands at n + 1 (a breach of RFC 3501 §7.4.1).
        page_shifted: bool,
        log: Vec<String>,
        /// Runs before each command is answered: the mailbox changes mid-read here.
        before_command: Option<Hook>,
    }

    type Hook = Box<dyn FnMut(&mut Server)>;

    impl Server {
        fn new(count: u32, gap_every: u32, unseen_every: u32, expunged_fetch: ExpungedFetch) -> Self {
            let mut s = Server { uid_validity: 1000, uid_next: 1, next_id: 1, messages: Vec::new(), expunged_fetch, expunge_anytime: false, hidden_by_sequence: None, hidden_from_uid_look: None, page_shifted: false, log: Vec::new(), before_command: None };
            for i in 0..count {
                if gap_every > 0 && i % gap_every == 0 {
                    s.uid_next += 1;
                }
                s.deliver(unseen_every == 0 || i % unseen_every != 0);
            }
            s
        }
        fn deliver(&mut self, seen: bool) {
            self.messages.push(Msg { id: self.next_id, uid: self.uid_next, seen });
            self.next_id += 1;
            self.uid_next += 1;
        }
    }

    struct Conn {
        server: Rc<RefCell<Server>>,
        /// The mailbox as this connection numbers it.
        view: Vec<Msg>,
        input: Vec<u8>,
        output: VecDeque<u8>,
    }

    impl Read for Conn {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let n = buf.len().min(self.output.len());
            for b in buf.iter_mut().take(n) {
                *b = self.output.pop_front().unwrap_or_default();
            }
            Ok(n)
        }
    }

    impl Write for Conn {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.input.extend_from_slice(buf);
            while let Some(at) = self.input.windows(2).position(|w| w == b"\r\n") {
                let line = String::from_utf8_lossy(&self.input[..at]).to_string();
                self.input.drain(..at + 2);
                let reply = self.answer(&line);
                self.output.extend(reply.into_bytes());
            }
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn parse_set(text: &str, max: u32) -> Vec<(u32, u32)> {
        text.split(',')
            .map(|part| {
                let num = |s: &str| if s == "*" { max } else { s.parse().unwrap_or(0) };
                let mut it = part.split(':');
                let a = num(it.next().unwrap_or("0"));
                let b = it.next().map(num).unwrap_or(a);
                (a.min(b), a.max(b))
            })
            .collect()
    }

    impl Conn {
        fn answer(&mut self, line: &str) -> String {
            let (tag, rest) = line.split_once(' ').unwrap_or((line, ""));
            let server = self.server.clone();
            let mut server = server.borrow_mut();
            server.log.push(rest.to_string());
            if let Some(mut hook) = server.before_command.take() {
                hook(&mut server);
                server.before_command = Some(hook);
            }
            let upper = rest.to_ascii_uppercase();
            if upper.starts_with("LOGIN ") || upper == "NOOP" {
                return format!("{tag} OK done\r\n");
            }
            if upper == "LOGOUT" {
                return format!("* BYE\r\n{tag} OK done\r\n");
            }
            if upper.starts_with("EXAMINE ") {
                self.view = server.messages.clone();
                return format!(
                    "* {} EXISTS\r\n* 0 RECENT\r\n* FLAGS (\\Seen \\Flagged)\r\n* OK [UIDVALIDITY {}] valid\r\n* OK [UIDNEXT {}] next\r\n{tag} OK [READ-ONLY] done\r\n",
                    self.view.len(),
                    server.uid_validity,
                    server.uid_next
                );
            }
            // RFC 3501 §7.4.1: no EXPUNGE while answering FETCH, STORE or SEARCH by sequence number.
            let by_sequence = upper.starts_with("FETCH ") || upper.starts_with("SEARCH ") || upper.starts_with("STORE ");
            let live: std::collections::HashSet<u64> = server.messages.iter().map(|m| m.id).collect();
            let mut out = String::new();
            if !by_sequence || server.expunge_anytime {
                for seq in (1..=self.view.len()).rev() {
                    if !live.contains(&self.view[seq - 1].id) {
                        self.view.remove(seq - 1);
                        out += &format!("* {seq} EXPUNGE\r\n");
                    }
                }
            }
            let known: std::collections::HashSet<u64> = self.view.iter().map(|m| m.id).collect();
            let arrived: Vec<Msg> = server.messages.iter().filter(|m| !known.contains(&m.id)).cloned().collect();
            if !arrived.is_empty() {
                self.view.extend(arrived);
                out += &format!("* {} EXISTS\r\n", self.view.len());
            }
            let current = |m: &Msg| server.messages.iter().find(|x| x.id == m.id).cloned();
            let (by_uid, command) = match upper.strip_prefix("UID ") {
                Some(c) => (true, c.to_string()),
                None => (false, upper.clone()),
            };
            if let Some(criteria) = command.strip_prefix("SEARCH ") {
                let hits: Vec<String> = self
                    .view
                    .iter()
                    .enumerate()
                    .filter_map(|(i, m)| current(m).map(|c| (i, c)))
                    .filter(|(_, m)| criteria.trim() == "ALL" || (criteria.trim() == "UNSEEN" && !m.seen))
                    .map(|(i, m)| if by_uid { m.uid.to_string() } else { (i + 1).to_string() })
                    .collect();
                let hits = if hits.is_empty() { String::new() } else { format!(" {}", hits.join(" ")) };
                return format!("{out}* SEARCH{hits}\r\n{tag} OK done\r\n");
            }
            if let Some(args) = command.strip_prefix("FETCH ") {
                let (set, items) = args.split_once(' ').unwrap_or((args, ""));
                let present: Vec<&Msg> = self.view.iter().filter(|m| live.contains(&m.id)).collect();
                let max = if by_uid { present.last().map(|m| m.uid).unwrap_or(0) } else { self.view.len() as u32 };
                let ranges = parse_set(set, max);
                let wants_header = items.contains("BODY.PEEK[HEADER");
                for (i, m) in self.view.iter().enumerate() {
                    let seq = i as u32 + 1;
                    let key = if by_uid { m.uid } else { seq };
                    if !ranges.iter().any(|(lo, hi)| (*lo..=*hi).contains(&key)) || (!by_uid && server.hidden_by_sequence == Some(m.id)) {
                        continue;
                    }
                    if !by_uid && !wants_header && server.hidden_from_uid_look == Some(m.id) {
                        continue;
                    }
                    let m = if !by_uid && wants_header && server.page_shifted {
                        match self.view.get(i + 1) {
                            Some(next) => next,
                            None => continue,
                        }
                    } else {
                        m
                    };
                    let m = match current(m) {
                        Some(c) => c,
                        None if by_uid || server.expunged_fetch == ExpungedFetch::Omit => continue,
                        None if server.expunged_fetch == ExpungedFetch::No => return format!("{tag} NO Some of the requested messages no longer exist\r\n"),
                        None => m.clone(),
                    };
                    let flags = if m.seen { "\\Seen" } else { "" };
                    if wants_header {
                        let header = format!("From: Sender {} <s@example.org>\r\nSubject: Message {}\r\n\r\n", m.uid % 7, m.uid);
                        out += &format!("* {seq} FETCH (UID {} FLAGS ({flags}) BODY[HEADER.FIELDS (FROM SUBJECT)] {{{}}}\r\n{header})\r\n", m.uid, header.len());
                    } else {
                        out += &format!("* {seq} FETCH (UID {})\r\n", m.uid);
                    }
                }
                return format!("{out}{tag} OK done\r\n");
            }
            format!("{out}{tag} BAD unknown\r\n")
        }
    }

    fn session(server: &Rc<RefCell<Server>>) -> imap::Session<Conn> {
        let conn = Conn { server: server.clone(), view: Vec::new(), input: Vec::new(), output: VecDeque::new() };
        imap::Client::new(conn).login("me", "pw").map_err(|e| e.0).expect("logs in")
    }

    /// The reading until 2026-12: EXAMINE, SEARCH UNSEEN, then by every UID.
    fn old_page(session: &mut imap::Session<Conn>, offset: u32, limit: u32, before_uid: Option<u32>) -> MailEnvelopePage {
        let mb = session.examine("INBOX").expect("examines");
        let unseen = session.search("UNSEEN").map(|s| s.len() as u32).unwrap_or(0);
        page_the_old_way(session, &mb, offset, limit, unseen, before_uid).expect("reads")
    }

    fn shape(page: &MailEnvelopePage) -> (u32, u32, bool, Vec<(u32, bool, String)>) {
        (page.total, page.unseen, page.ended, page.messages.iter().map(|m| (m.uid, m.seen, m.subject.clone())).collect())
    }

    /// xorshift: every history can be replayed from its seed.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn int(&mut self, lo: u32, hi: u32) -> u32 {
            lo + (self.next() % u64::from(hi - lo + 1)) as u32
        }
        fn chance(&mut self, p: f64) -> bool {
            (self.next() % 10_000) as f64 / 10_000.0 < p
        }
    }

    fn mutate(server: &mut Server, r: &mut Rng, renumber: bool) {
        let roll = r.int(0, 99);
        if roll < 30 {
            for _ in 0..r.int(1, 5) {
                let seen = r.chance(0.6);
                server.deliver(seen);
            }
        } else if roll < 65 {
            for _ in 0..r.int(1, 6) {
                if server.messages.is_empty() {
                    break;
                }
                let at = r.int(0, server.messages.len() as u32 - 1) as usize;
                server.messages.remove(at);
            }
        } else if roll < 90 {
            if !server.messages.is_empty() {
                let at = r.int(0, server.messages.len() as u32 - 1) as usize;
                server.messages[at].seen = r.chance(0.5);
            }
        } else if renumber && roll < 93 {
            // The server renumbers the mailbox: a new epoch, every UID new.
            server.uid_validity += 1;
            let mut next = 1;
            for m in &mut server.messages {
                m.uid = next;
                next += 1;
            }
            server.uid_next = next;
        }
    }

    fn server_for(r: &mut Rng) -> Rc<RefCell<Server>> {
        let modes = [ExpungedFetch::No, ExpungedFetch::Data, ExpungedFetch::Omit];
        let mode = modes[r.int(0, 2) as usize];
        let count = if r.chance(0.1) { r.int(0, 3) } else { r.int(1, 400) };
        let (gap, unseen) = (r.int(2, 11), r.int(2, 9));
        Rc::new(RefCell::new(Server::new(count, gap, unseen, mode)))
    }

    /// The sample size: the default keeps each oracle near a few seconds;
    /// `ORACLE_SEEDS=<n>` runs n random histories per oracle and every
    /// boundary of the sweep (the big run of the plan: `ORACLE_SEEDS=400`).
    fn big_sample() -> Option<u64> {
        std::env::var("ORACLE_SEEDS").ok().and_then(|v| v.parse().ok()).filter(|n| *n > 0)
    }

    #[test]
    fn pages_the_list_as_the_old_way_did_over_random_histories() {
        let (mut pages, mut old_way, mut quiet_old_way) = (0, 0, 0);
        for seed in 1..=big_sample().unwrap_or(80) {
            let mut r = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
            let server = server_for(&mut r);
            let mut new = session(&server);
            let mut old = session(&server);
            let limit = r.int(1, 50);
            let mut held: Vec<u32> = Vec::new();
            for step in 0..14 {
                let changed = step > 0 && r.chance(0.6);
                if changed {
                    for _ in 0..r.int(1, 3) {
                        mutate(&mut server.borrow_mut(), &mut r, true);
                    }
                }
                let refresh = held.is_empty() || r.chance(0.15);
                let before = if refresh { None } else { held.iter().min().copied() };
                let offset = if refresh { 0 } else { held.len() as u32 };
                let from = server.borrow().log.len();
                let got = list_page(&mut new, "INBOX", offset, limit, before).expect("reads");
                let took_old_way = server.borrow().log[from..].iter().any(|l| l.starts_with("UID SEARCH ALL"));
                let want = old_page(&mut old, offset, limit, before);
                assert_eq!(shape(&got), shape(&want), "seed {seed}, step {step}");
                pages += 1;
                if took_old_way {
                    old_way += 1;
                    if !changed {
                        quiet_old_way += 1;
                    }
                }
                let uids = got.messages.iter().map(|m| m.uid);
                if refresh {
                    held = uids.collect();
                } else {
                    let empty = got.messages.is_empty();
                    held.extend(uids);
                    if empty {
                        break;
                    }
                }
            }
        }
        assert_eq!(quiet_old_way, 0, "a page with nothing changed before it never needs the old way");
        assert!(old_way * 20 < pages, "the old way stays the exception: {old_way} of {pages}");
    }

    #[test]
    fn keeps_order_no_duplicates_and_no_gaps_when_the_mailbox_changes_mid_read() {
        for seed in 1001..1001 + big_sample().unwrap_or(120) {
            let mut r = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
            let server = server_for(&mut r);
            // One server in five tells of an expunge where RFC 3501 says it may not.
            server.borrow_mut().expunge_anytime = r.chance(0.2);
            let mut s = session(&server);
            let limit = r.int(1, 50);
            let first = list_page(&mut s, "INBOX", 0, limit, None).expect("reads");
            let below = first.messages.last().map(|m| m.uid);
            let at = [r.int(1, 5), r.int(1, 5)];
            let at_start: Vec<Msg> = server.borrow().messages.clone();
            let ever = Rc::new(RefCell::new(at_start.clone()));
            let ever_in_hook = ever.clone();
            let mut n = 0;
            let mut hook_rng = Rng(r.next() | 1);
            server.borrow_mut().before_command = Some(Box::new(move |srv: &mut Server| {
                n += 1;
                if at.contains(&n) {
                    mutate(srv, &mut hook_rng, false);
                    let mut ever = ever_in_hook.borrow_mut();
                    for m in &srv.messages {
                        if !ever.iter().any(|x| x.id == m.id) {
                            ever.push(m.clone());
                        }
                    }
                }
            }));
            let page = list_page(&mut s, "INBOX", first.messages.len() as u32, limit, below).expect("reads");
            server.borrow_mut().before_command = None;
            let now: Vec<u64> = server.borrow().messages.iter().map(|m| m.id).collect();
            let ever = ever.borrow();
            let uids: Vec<u32> = page.messages.iter().map(|m| m.uid).collect();
            let mut sorted = uids.clone();
            sorted.sort_unstable_by(|a, b| b.cmp(a));
            sorted.dedup();
            assert_eq!(uids, sorted, "seed {seed}: newest first, nothing twice");
            assert!(uids.len() as u32 <= limit, "seed {seed}");
            assert!(uids.iter().all(|u| below.is_none_or(|b| *u < b)), "seed {seed}: nothing at or above the page above");
            assert!(uids.iter().all(|u| ever.iter().any(|m| m.uid == *u)), "seed {seed}: only what the mailbox held");
            let removed = ever.iter().any(|m| !now.contains(&m.id));
            let bottom = if uids.len() as u32 == limit || removed { uids.last().copied().unwrap_or(u32::MAX) } else { 0 };
            let missed: Vec<u32> = at_start
                .iter()
                .filter(|m| now.contains(&m.id) && below.is_none_or(|b| m.uid < b) && m.uid >= bottom && !uids.contains(&m.uid))
                .map(|m| m.uid)
                .collect();
            assert!(missed.is_empty(), "seed {seed}: no gap, missed {missed:?}");
        }
    }

    #[test]
    fn reads_the_page_by_every_uid_when_a_fetch_by_sequence_number_leaves_a_message_out() {
        for (count, hidden) in [(40u32, 40u64), (40, 3), (200, 150)] {
            let server = Rc::new(RefCell::new(Server::new(count, 3, 7, ExpungedFetch::No)));
            let mut s = session(&server);
            let first = list_page(&mut s, "INBOX", 0, 30, None).expect("reads");
            server.borrow_mut().hidden_by_sequence = Some(hidden);
            for (offset, before) in [(0, None), (30, first.messages.last().map(|m| m.uid))] {
                let from = server.borrow().log.len();
                let got = list_page(&mut s, "INBOX", offset, 30, before).expect("reads");
                let hidden_shown = got.messages.iter().any(|m| server.borrow().messages.iter().any(|x| x.id == hidden && x.uid == m.uid));
                let want = old_page(&mut session(&server), offset, 30, before);
                assert_eq!(shape(&got), shape(&want), "{count}, {hidden}, {offset}");
                if want.messages.iter().any(|m| server.borrow().messages.iter().any(|x| x.id == hidden && x.uid == m.uid)) {
                    assert!(hidden_shown && server.borrow().log[from..].iter().any(|l| l.starts_with("UID SEARCH ALL")), "{count}, {hidden}, {offset}");
                }
            }
        }
    }

    #[test]
    fn a_short_page_of_the_old_way_is_no_end_while_messages_lie_below_it() {
        // Review `mail-abruf-nachzug-2-1`, H2: a message expunged between `UID SEARCH ALL` and `UID FETCH` is left
        // out of the fetch (RFC 3501 §6.4.8), the page is one short, and more lies below. Only what the search found
        // below says whether the page ended. The page sizes of both shells: 50 on the desktop, 30 on the phone.
        for limit in [50u32, 30] {
            let server = Rc::new(RefCell::new(Server::new(200, 3, 7, ExpungedFetch::No)));
            let mut s = session(&server);
            let first = list_page(&mut s, "INBOX", 0, limit, None).expect("reads");
            assert!(!first.ended, "{limit}");
            let before = first.messages.last().map(|m| m.uid);
            let messages = server.borrow().messages.clone();
            // The fetch by sequence number leaves one out: the page goes the old way.
            server.borrow_mut().hidden_by_sequence = Some(messages[200 - limit as usize - 3].id);
            let doomed = messages[200 - limit as usize - 5].id;
            server.borrow_mut().before_command = Some(Box::new(move |srv: &mut Server| {
                if srv.log.last().is_some_and(|l| l.to_ascii_uppercase().starts_with("UID FETCH")) {
                    srv.messages.retain(|m| m.id != doomed);
                }
            }));
            let page = list_page(&mut s, "INBOX", limit, limit, before).expect("reads");
            server.borrow_mut().before_command = None;
            assert!(server.borrow().log.iter().any(|l| l.starts_with("UID SEARCH ALL")), "{limit}: read the old way");
            assert_eq!(page.messages.len(), limit as usize - 1, "{limit}: one short");
            assert!(!page.ended, "{limit}: more lies below");
            let lowest = page.messages.last().map(|m| m.uid).expect("a row");
            assert!(server.borrow().messages.iter().any(|m| m.uid < lowest), "{limit}");
        }
        // The last page: the search finds no more below than asked for, and the page ends, short or not.
        let server = Rc::new(RefCell::new(Server::new(40, 3, 7, ExpungedFetch::No)));
        let first = list_page(&mut session(&server), "INBOX", 0, 30, None).expect("reads");
        let hidden = server.borrow().messages[2].id;
        server.borrow_mut().hidden_by_sequence = Some(hidden);
        let last = list_page(&mut session(&server), "INBOX", 30, 30, first.messages.last().map(|m| m.uid)).expect("reads");
        assert_eq!(last.messages.len(), 10);
        assert!(last.ended);
        // A full page by sequence number reaching sequence 1 ends; one above it does not.
        let server = Rc::new(RefCell::new(Server::new(60, 3, 7, ExpungedFetch::No)));
        let first = list_page(&mut session(&server), "INBOX", 0, 30, None).expect("reads");
        let second = list_page(&mut session(&server), "INBOX", 30, 30, first.messages.last().map(|m| m.uid)).expect("reads");
        assert_eq!(second.messages.len(), 30);
        assert!(!first.ended && second.ended);
    }

    #[test]
    fn the_end_below_a_page_is_proven_to_the_one_message_and_an_empty_fetch_proves_none() {
        // Review `mail-abruf-nachzug-2-2`, F-4: one message below a full page is no end, none below it is, on both
        // ways. A message hidden from the FETCH by sequence number sends the page the old way, nothing else changes.
        for limit in [50u32, 30] {
            for old_way in [false, true] {
                for (below, ended) in [(limit + 1, false), (limit, true)] {
                    let server = Rc::new(RefCell::new(Server::new(limit + below, 3, 7, ExpungedFetch::No)));
                    let mut s = session(&server);
                    let first = list_page(&mut s, "INBOX", 0, limit, None).expect("reads");
                    if old_way {
                        let hidden = server.borrow().messages[1].id;
                        server.borrow_mut().hidden_by_sequence = Some(hidden);
                    }
                    let from = server.borrow().log.len();
                    let page = list_page(&mut s, "INBOX", limit, limit, first.messages.last().map(|m| m.uid)).expect("reads");
                    let label = format!("{limit}, old way {old_way}, {below} below");
                    assert_eq!(server.borrow().log[from..].iter().any(|l| l.starts_with("UID SEARCH ALL")), old_way, "{label}");
                    assert_eq!(page.messages.len(), limit as usize, "{label}");
                    assert_eq!(page.ended, ended, "{label}");
                }
            }
        }
        // Probe Q1: every message of the page expunged between `UID SEARCH ALL` and `UID FETCH`: the fetch comes back
        // empty, and more lies below it.
        for limit in [50u32, 30] {
            let server = Rc::new(RefCell::new(Server::new(200, 3, 7, ExpungedFetch::No)));
            let mut s = session(&server);
            let first = list_page(&mut s, "INBOX", 0, limit, None).expect("reads");
            let hidden = server.borrow().messages[200 - limit as usize - 3].id;
            server.borrow_mut().hidden_by_sequence = Some(hidden);
            server.borrow_mut().before_command = Some(Box::new(|srv: &mut Server| {
                let Some(line) = srv.log.last().filter(|l| l.to_ascii_uppercase().starts_with("UID FETCH")) else { return };
                let set: Vec<u32> = line.split_whitespace().nth(2).unwrap_or("").split(',').filter_map(|u| u.parse().ok()).collect();
                srv.messages.retain(|m| !set.contains(&m.uid));
            }));
            let page = list_page(&mut s, "INBOX", limit, limit, first.messages.last().map(|m| m.uid)).expect("reads");
            server.borrow_mut().before_command = None;
            assert!(server.borrow().log.iter().any(|l| l.starts_with("UID SEARCH ALL")), "{limit}: read the old way");
            assert!(page.messages.is_empty(), "{limit}: the fetch came back empty");
            assert!(!page.ended, "{limit}: more lies below");
            let lowest = first.messages.last().map(|m| m.uid).expect("a row");
            assert!(server.borrow().messages.iter().filter(|m| m.uid < lowest).count() > 0, "{limit}");
        }
    }

    /// A later page of 300 messages, the page above it read rightly; then `bend` changes how the server answers.
    fn later_page_against_the_old_way(bend: impl Fn(&mut Server, &[Msg])) {
        let server = Rc::new(RefCell::new(Server::new(300, 4, 5, ExpungedFetch::No)));
        let mut s = session(&server);
        let first = list_page(&mut s, "INBOX", 0, 30, None).expect("reads");
        let before = first.messages.last().map(|m| m.uid);
        let messages = server.borrow().messages.clone();
        bend(&mut server.borrow_mut(), &messages);
        let from = server.borrow().log.len();
        let got = list_page(&mut s, "INBOX", 30, 30, before).expect("reads");
        let want = old_page(&mut session(&server), 30, 30, before);
        assert_eq!(shape(&got), shape(&want));
        assert!(got.messages.iter().all(|m| before.is_none_or(|b| m.uid < b)), "no row of the page above");
        assert!(server.borrow().log[from..].iter().any(|l| l.starts_with("UID SEARCH ALL")), "read the old way");
    }

    #[test]
    fn reads_a_later_page_the_old_way_when_the_boundary_searchs_fetch_by_sequence_number_leaves_a_number_out() {
        // Review of `mail-abruf`, F11: the message just below the boundary, inside the first look.
        later_page_against_the_old_way(|server, messages| server.hidden_from_uid_look = Some(messages[265].id));
    }

    #[test]
    fn takes_a_boundary_of_uid_zero_as_no_boundary_like_the_typescript_client() {
        // Review of `mail-abruf`, round 2: TypeScript read `beforeUid = 0` as none, Rust as "below 0".
        let server = Rc::new(RefCell::new(Server::new(80, 3, 7, ExpungedFetch::No)));
        let by_offset = list_page(&mut session(&server), "INBOX", 30, 30, None).expect("reads");
        let below_zero = list_page(&mut session(&server), "INBOX", 30, 30, Some(0)).expect("reads");
        assert_eq!(by_offset.messages.len(), 30);
        assert_eq!(shape(&below_zero), shape(&by_offset));
    }

    #[test]
    fn reads_a_later_page_the_old_way_when_the_server_moved_its_numbers_without_telling() {
        // Review of `mail-abruf`, F1: the page read by sequence number would reach one row into the page above.
        later_page_against_the_old_way(|server, _| server.page_shifted = true);
    }

    #[test]
    fn finds_the_boundary_of_a_later_page_wherever_the_lists_length_puts_the_first_look() {
        // Every offset from 0 to the whole mailbox, with the boundary anywhere,
        // including just at the edge of a look.
        for gap_every in [0, 4] {
            let server = Rc::new(RefCell::new(Server::new(300, gap_every, 5, ExpungedFetch::No)));
            let mut new = session(&server);
            let mut old = session(&server);
            let uids: Vec<u32> = server.borrow().messages.iter().map(|m| m.uid).collect();
            // The default sample takes four boundaries (inside, at the top, past the end); the big run all eight.
            let all = [uids[0], uids[1], uids[30], uids[150], uids[259], uids[260], uids[299], uids[299] + 1];
            let boundaries: Vec<u32> = if big_sample().is_some() { all.to_vec() } else { vec![uids[1], uids[150], uids[260], uids[299] + 1] };
            for before in boundaries {
                for offset in 0..=300 {
                    let from = server.borrow().log.len();
                    let got = list_page(&mut new, "INBOX", offset, 30, Some(before)).expect("reads");
                    let old_way = server.borrow().log[from..].iter().any(|l| l.starts_with("UID SEARCH ALL"));
                    assert!(!old_way, "{gap_every}, {before}, {offset}: read the old way");
                    assert_eq!(shape(&got), shape(&old_page(&mut old, offset, 30, Some(before))), "{gap_every}, {before}, {offset}");
                }
            }
        }
    }

    #[test]
    fn reads_a_later_page_in_one_short_look_when_nothing_moved() {
        for (size, moved) in [200, 5_000, 50_000].into_iter().flat_map(|size| [(size, 0i32), (size, -15), (size, 15)]) {
            let server = Rc::new(RefCell::new(Server::new(size, 3, 7, ExpungedFetch::No)));
            let mut s = session(&server);
            let first = list_page(&mut s, "INBOX", 0, 50, None).expect("reads");
            // 15 of the rows deleted, or 15 new mails: the list's length is off by 15.
            if moved < 0 {
                let gone: Vec<u32> = first.messages[..15].iter().map(|m| m.uid).collect();
                server.borrow_mut().messages.retain(|m| !gone.contains(&m.uid));
            }
            for _ in 0..moved.max(0) {
                server.borrow_mut().deliver(true);
            }
            let from = server.borrow().log.len();
            let next = list_page(&mut s, "INBOX", 50, 50, first.messages.last().map(|m| m.uid)).expect("reads");
            let commands: Vec<String> = server.borrow().log[from..].iter().map(|l| l.split(' ').next().unwrap_or_default().to_string()).collect();
            assert_eq!(commands, ["EXAMINE", "SEARCH", "FETCH", "FETCH"], "{size}, {moved}");
            assert_eq!(next.messages.len(), 50);
            assert!(next.messages[0].uid < first.messages[49].uid);
        }
    }
}

/// Actions on one message at the epoch their UID was read under (plan
/// `mail-einzelaktion-epoche`), against a played server that can renumber its
/// mailbox between the read and the action.
#[cfg(test)]
mod single_action_tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::VecDeque;
    use std::io::{Read, Write};
    use std::rc::Rc;

    const RAW: &str = "From: Anna <anna@example.org>\r\nTo: me@example.org\r\nSubject: Hello\r\nMessage-ID: <a@x>\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nHi there.\r\n--b\r\nContent-Type: application/pdf; name=a.pdf\r\nContent-Disposition: attachment; filename=a.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERg==\r\n--b--\r\n";

    struct Server {
        /// The epoch the server names; `None` for one that names none.
        uid_validity: Option<u32>,
        uids: Vec<u32>,
        log: Vec<String>,
    }

    struct Conn {
        server: Rc<RefCell<Server>>,
        input: Vec<u8>,
        output: VecDeque<u8>,
    }

    impl Read for Conn {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let n = buf.len().min(self.output.len());
            for b in buf.iter_mut().take(n) {
                *b = self.output.pop_front().unwrap_or_default();
            }
            Ok(n)
        }
    }

    impl Write for Conn {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.input.extend_from_slice(buf);
            while let Some(at) = self.input.windows(2).position(|w| w == b"\r\n") {
                let line = String::from_utf8_lossy(&self.input[..at]).to_string();
                self.input.drain(..at + 2);
                let reply = self.answer(&line);
                self.output.extend(reply.into_bytes());
            }
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl Conn {
        fn answer(&mut self, line: &str) -> String {
            let (tag, rest) = line.split_once(' ').unwrap_or((line, ""));
            let mut server = self.server.borrow_mut();
            let upper = rest.to_ascii_uppercase();
            if !upper.starts_with("LOGIN ") {
                server.log.push(rest.to_string());
            }
            if upper.starts_with("LOGIN ") || upper == "NOOP" || upper == "LOGOUT" {
                return format!("{tag} OK done\r\n");
            }
            if upper == "CAPABILITY" {
                return format!("* CAPABILITY IMAP4rev1 MOVE UIDPLUS\r\n{tag} OK done\r\n");
            }
            if upper.starts_with("SELECT ") || upper.starts_with("EXAMINE ") {
                let epoch = server.uid_validity.map(|v| format!("* OK [UIDVALIDITY {v}] valid\r\n")).unwrap_or_default();
                return format!("* {} EXISTS\r\n* 0 RECENT\r\n* FLAGS (\\Seen \\Flagged)\r\n{epoch}{tag} OK done\r\n", server.uids.len());
            }
            let Some(command) = upper.strip_prefix("UID ") else { return format!("{tag} BAD unknown\r\n") };
            let (verb, args) = command.split_once(' ').unwrap_or((command, ""));
            let set: Vec<u32> = args.split(' ').next().unwrap_or("").split(',').filter_map(|v| v.parse().ok()).collect();
            let seq_of = |uid: u32, uids: &[u32]| uids.iter().position(|u| *u == uid).map(|i| i + 1);
            match verb {
                "FETCH" if args.contains("BODY.PEEK[]") => {
                    let mut out = String::new();
                    for uid in &set {
                        if let Some(seq) = seq_of(*uid, &server.uids) {
                            out += &format!("* {seq} FETCH (UID {uid} BODY[] {{{}}}\r\n{RAW})\r\n", RAW.len());
                        }
                    }
                    format!("{out}{tag} OK done\r\n")
                }
                "FETCH" => {
                    let mut out = String::new();
                    for uid in &set {
                        if let Some(seq) = seq_of(*uid, &server.uids) {
                            out += &format!("* {seq} FETCH (UID {uid} FLAGS (\\Seen))\r\n");
                        }
                    }
                    format!("{out}{tag} OK done\r\n")
                }
                "MOVE" | "EXPUNGE" => {
                    server.uids.retain(|u| !set.contains(u));
                    format!("{tag} OK done\r\n")
                }
                "STORE" => format!("{tag} OK done\r\n"),
                _ => format!("{tag} BAD unknown\r\n"),
            }
        }
    }

    fn played(uid_validity: Option<u32>) -> (Rc<RefCell<Server>>, imap::Session<Conn>) {
        let server = Rc::new(RefCell::new(Server { uid_validity, uids: vec![2, 3], log: Vec::new() }));
        let conn = Conn { server: server.clone(), input: Vec::new(), output: VecDeque::new() };
        let session = imap::Client::new(conn).login("me", "pw").map_err(|e| e.0).expect("logs in");
        (server, session)
    }

    /// Every action on one message, as a command sends it.
    fn act(session: &mut imap::Session<Conn>, which: &str, epoch: u32) -> Result<String, String> {
        match which {
            "seen" => write_one(session, "INBOX", epoch, 2, OneWrite::Seen(true)).map(|_| String::new()),
            "unflag" => write_one(session, "INBOX", epoch, 2, OneWrite::Flagged(false)).map(|_| String::new()),
            "junk" => write_one(session, "INBOX", epoch, 2, OneWrite::Junk(true)).map(|_| String::new()),
            "move" => write_one(session, "INBOX", epoch, 2, OneWrite::Move("Trash")).map(|_| String::new()),
            "delete" => bulk_in(session, "INBOX", &[2], epoch, &MailBulkAction::Delete).map(|r| format!("{}:{:?}", r[0].status, r[0].reason)),
            "message" => read_one(session, "INBOX", epoch, 2).and_then(|(raw, at)| message_from_raw(&raw, 2, at)).map(|m| format!("{}|{:?}", m.subject, m.uid_validity)),
            "raw" => read_one(session, "INBOX", epoch, 2).map(|(raw, _)| raw_message_base64(&raw)),
            "attachment" => read_one(session, "INBOX", epoch, 2).and_then(|(raw, _)| attachment_contents(&raw, &[0])).map(|f| f.into_iter().map(|a| a.content_base64).collect::<Vec<_>>().join(",")),
            other => panic!("no action {other}"),
        }
    }

    const ACTIONS: [&str; 8] = ["seen", "unflag", "junk", "move", "delete", "message", "raw", "attachment"];

    /// A command that names the message by its number.
    fn names_a_uid(command: &str) -> bool {
        command.to_ascii_uppercase().starts_with("UID ")
    }

    #[test]
    fn every_single_action_is_refused_after_a_renumbering_and_sends_no_uid_command() {
        for which in ACTIONS {
            // Read at epoch 1000; the server has renumbered the mailbox since.
            let (server, mut session) = played(Some(1001));
            let answer = act(&mut session, which, 1000);
            if which == "delete" {
                assert_eq!(answer.as_deref(), Ok("failed:Some(\"changed\")"), "{which}");
            } else {
                assert_eq!(answer, Err(MAILBOX_CHANGED.to_string()), "{which}");
            }
            let log = server.borrow().log.clone();
            assert!(!log.iter().any(|c| names_a_uid(c)), "{which} sent a UID command after the epoch changed: {log:?}");
            assert_eq!(server.borrow().uids, vec![2, 3], "{which} touched the mailbox");
        }
    }

    /// The commands before plan `mail-einzelaktion-epoche`, written down as
    /// they were sent: the same session, no epoch compared.
    fn the_old_way(session: &mut imap::Session<Conn>, which: &str) -> Result<String, String> {
        let select = |s: &mut imap::Session<Conn>| s.select("INBOX").map(|_| ()).map_err(|e| format!("select failed: {e}"));
        let examine = |s: &mut imap::Session<Conn>| s.examine("INBOX").map_err(|e| format!("examine failed: {e}"));
        match which {
            "seen" => { select(session)?; session.uid_store("2", "+FLAGS (\\Seen)").map_err(|e| e.to_string())?; Ok(String::new()) }
            "unflag" => { select(session)?; session.uid_store("2", "-FLAGS (\\Flagged)").map_err(|e| e.to_string())?; Ok(String::new()) }
            "junk" => {
                select(session)?;
                session.uid_store("2", "+FLAGS ($Junk)").map_err(|e| e.to_string())?;
                let _ = session.uid_store("2", "-FLAGS ($NotJunk)");
                Ok(String::new())
            }
            "move" => {
                select(session)?;
                if !session.capabilities().map_err(|e| e.to_string())?.has_str("MOVE") { return Err("MAIL_BULK_UNSUPPORTED".into()); }
                session.uid_mv("2", "Trash").map_err(|e| e.to_string())?;
                Ok(String::new())
            }
            "delete" => bulk_in(session, "INBOX", &[2], 1000, &MailBulkAction::Delete).map(|r| format!("{}:{:?}", r[0].status, r[0].reason)),
            "message" => { let mb = examine(session)?; let raw = fetch_raw(session, 2)?; message_from_raw(&raw, 2, mb.uid_validity).map(|m| format!("{}|{:?}", m.subject, m.uid_validity)) }
            "raw" => { examine(session)?; Ok(raw_message_base64(&fetch_raw(session, 2)?)) }
            "attachment" => { examine(session)?; attachment_contents(&fetch_raw(session, 2)?, &[0]).map(|f| f.into_iter().map(|a| a.content_base64).collect::<Vec<_>>().join(",")) }
            other => panic!("no action {other}"),
        }
    }

    #[test]
    fn at_an_unchanged_epoch_every_action_sends_what_it_sent_before_and_answers_the_same() {
        for which in ACTIONS {
            let (old_server, mut old) = played(Some(1000));
            let (new_server, mut new) = played(Some(1000));
            let was = the_old_way(&mut old, which);
            let is = act(&mut new, which, 1000);
            assert_eq!(is, was, "{which}");
            assert!(is.is_ok(), "{which}: {is:?}");
            assert_eq!(new_server.borrow().log, old_server.borrow().log, "{which}");
            assert_eq!(new_server.borrow().uids, old_server.borrow().uids, "{which}");
        }
    }

    #[test]
    fn a_server_that_names_no_epoch_is_epoch_0_and_compared_like_any_other() {
        for which in ACTIONS {
            let (_, mut session) = played(None);
            assert!(act(&mut session, which, 0).is_ok(), "{which} refused at the epoch 0 of a server that names none");
            let (server, mut session) = played(None);
            assert!(act(&mut session, which, 1000).is_err() || which == "delete", "{which} acted at 1000 on a server naming none");
            assert!(!server.borrow().log.iter().any(|c| names_a_uid(c)), "{which}");
        }
        let (_, mut session) = played(None);
        assert_eq!(act(&mut session, "message", 0).map(|m| m.ends_with("|Some(0)")), Ok(true), "a message read there names epoch 0");
    }
}
