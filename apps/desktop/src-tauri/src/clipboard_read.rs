//! The clipboard's text for "Paste" in the app's own menu and a template's `{{clipboard}}`
//! (issue #214), under Linux only.
//!
//! WebKitGTK refuses every script read of the clipboard (`navigator.clipboard.readText()` and
//! `read()` throw `NotAllowedError`) unless the web view's setting `javascript-can-access-clipboard`
//! is on, and wry leaves it off. A click does not change that, and neither does text the page wrote
//! itself (measured on 21.12.2026 with WebKitGTK 2.52.6, another program's text on the clipboard).
//! Ctrl+V still works: that is the system's paste event, not a read by a script.
//!
//! The setting stays off: it would let every script in every frame of a web view read the clipboard
//! at any time, without anyone acting. Instead the page asks this command after the web view refused,
//! and only while it holds a person's action (`apps/desktop/src/services/clipboardRead.ts`).
//!
//! What it does, and nothing more: it reads the clipboard's text (and, for the menu's paste into a
//! note's editor, its HTML: `read_clipboard_formats`; no image, no file list),
//! answers the one window that asked, and writes nothing about it anywhere: no log line, nothing in
//! the diagnostics. On every other system it refuses, so a refusal the person gave there (the Mac's
//! "Paste" bubble) is never gone around.

/// How long the owner of the clipboard may take to hand over its text.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const ANSWER_WITHIN: std::time::Duration = std::time::Duration::from_secs(5);

#[tauri::command]
pub async fn read_clipboard_text(app: tauri::AppHandle) -> Result<String, String> {
    read(app).await
}

#[cfg(target_os = "linux")]
async fn read(app: tauri::AppHandle) -> Result<String, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    // GTK's clipboard lives on the main thread; the request answers there without blocking it.
    app.run_on_main_thread(move || {
        let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
        clipboard.request_text(move |_, text| {
            let _ = tx.send(text.map(str::to_owned));
        });
    })
    .map_err(|_| "clipboard read unavailable".to_string())?;
    within(rx, ANSWER_WITHIN).await
}

/// The owner's answer, or a refusal once `limit` has passed: a program that holds the clipboard and
/// never answers costs the person one message, never a window that stands. The main thread does not
/// wait at all; the request answers there when the owner does, and a late answer finds no one.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
async fn within(rx: tokio::sync::oneshot::Receiver<Option<String>>, limit: std::time::Duration) -> Result<String, String> {
    match tokio::time::timeout(limit, rx).await {
        Ok(Ok(text)) => answer(text),
        Ok(Err(_)) => Err("clipboard read unavailable".to_string()),
        Err(_) => Err("clipboard read timed out".to_string()),
    }
}

#[cfg(not(target_os = "linux"))]
async fn read(_app: tauri::AppHandle) -> Result<String, String> {
    Err("clipboard read unavailable".to_string())
}

/// The clipboard's text and HTML, for "Paste" from the app's menu into a note's editor (review 3 of
/// issue #209): the HTML of a copy out of Plainva names the copy (`data-plainva-copy`), which then
/// pastes as its Markdown, as Ctrl+V does with the HTML its event carries. The same rules as the text
/// alone: only asked after the web view refused and while the page holds a person's action, nothing
/// logged, every other system refuses. HTML too large to be a copy out of Plainva (`HTML_MAX_BYTES`)
/// or in no encoding a program writes it in (UTF-8, UTF-16 with its byte-order mark) is no HTML.
#[derive(serde::Serialize, Debug, PartialEq, Eq)]
pub struct ClipboardFormats {
    plain: String,
    html: String,
}

/// More HTML than a copy out of Plainva writes (its passage is kept up to 256 K characters, its HTML a
/// few times that); a larger one is another program's and not needed for the decision.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const HTML_MAX_BYTES: usize = 8 * 1024 * 1024;

#[tauri::command]
pub async fn read_clipboard_formats(app: tauri::AppHandle) -> Result<ClipboardFormats, String> {
    read_formats(app).await
}

#[cfg(target_os = "linux")]
async fn read_formats(app: tauri::AppHandle) -> Result<ClipboardFormats, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<(Option<String>, Vec<u8>)>();
    // Both requests answer on the main thread, one after the other, without blocking it.
    app.run_on_main_thread(move || {
        let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
        clipboard.request_text(move |clipboard, text| {
            let text = text.map(str::to_owned);
            clipboard.request_contents(&gtk::gdk::Atom::intern("text/html"), move |_, data| {
                let _ = tx.send((text, data.data()));
            });
        });
    })
    .map_err(|_| "clipboard read unavailable".to_string())?;
    match tokio::time::timeout(ANSWER_WITHIN, rx).await {
        Ok(Ok((text, html))) => formats_answer(text, &html),
        Ok(Err(_)) => Err("clipboard read unavailable".to_string()),
        Err(_) => Err("clipboard read timed out".to_string()),
    }
}

#[cfg(not(target_os = "linux"))]
async fn read_formats(_app: tauri::AppHandle) -> Result<ClipboardFormats, String> {
    Err("clipboard read unavailable".to_string())
}

/// Text and HTML as the page reads them; neither is a refusal the menu reports, as no text was.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn formats_answer(text: Option<String>, html: &[u8]) -> Result<ClipboardFormats, String> {
    let html = html_text(html);
    if text.is_none() && html.is_empty() {
        return Err("no text on the clipboard".to_string());
    }
    Ok(ClipboardFormats { plain: text.unwrap_or_default(), html })
}

/// The HTML's text: UTF-16 where its byte-order mark says so (Firefox writes it that way), else
/// UTF-8 (a mark dropped); anything else, and anything over `HTML_MAX_BYTES`, is no HTML.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn html_text(bytes: &[u8]) -> String {
    if bytes.len() > HTML_MAX_BYTES {
        return String::new();
    }
    let utf16 = |rest: &[u8], little: bool| -> String {
        let (pairs, odd) = rest.as_chunks::<2>();
        if !odd.is_empty() {
            return String::new();
        }
        let units = pairs.iter().map(|&p| if little { u16::from_le_bytes(p) } else { u16::from_be_bytes(p) });
        char::decode_utf16(units).collect::<Result<String, _>>().unwrap_or_default()
    };
    match bytes {
        [0xFF, 0xFE, rest @ ..] => utf16(rest, true),
        [0xFE, 0xFF, rest @ ..] => utf16(rest, false),
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8(rest.to_vec()).unwrap_or_default(),
        _ => String::from_utf8(bytes.to_vec()).unwrap_or_default(),
    }
}

/// No text on the clipboard (a picture, files, nothing) is a refusal the menu reports, as before.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn answer(text: Option<String>) -> Result<String, String> {
    text.ok_or_else(|| "no text on the clipboard".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn an_owner_that_never_answers_is_a_refusal_after_the_limit() {
        let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
        let started = std::time::Instant::now();
        let result = within(rx, std::time::Duration::from_millis(200)).await;
        assert_eq!(result, Err("clipboard read timed out".to_string()));
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
        drop(tx);
    }

    #[tokio::test]
    async fn an_answer_in_time_is_the_text_and_a_vanished_request_a_refusal() {
        let (tx, rx) = tokio::sync::oneshot::channel();
        tx.send(Some("from Firefox".to_string())).unwrap();
        assert_eq!(within(rx, std::time::Duration::from_secs(5)).await, Ok("from Firefox".to_string()));
        let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
        drop(tx);
        assert_eq!(within(rx, std::time::Duration::from_secs(5)).await, Err("clipboard read unavailable".to_string()));
    }

    #[test]
    fn the_limit_is_short_enough_for_a_menu() {
        assert!(ANSWER_WITHIN <= std::time::Duration::from_secs(5));
    }

    #[test]
    fn html_is_read_in_the_encodings_programs_write_it_in_and_nothing_else() {
        let html = "<div data-plainva-copy=\"a1b2c3d4\">Ü 😀</div>";
        assert_eq!(html_text(html.as_bytes()), html);
        assert_eq!(html_text(&[&[0xEF, 0xBB, 0xBF][..], html.as_bytes()].concat()), html);
        let le: Vec<u8> = [0xFF, 0xFE].into_iter().chain(html.encode_utf16().flat_map(u16::to_le_bytes)).collect();
        assert_eq!(html_text(&le), html);
        let be: Vec<u8> = [0xFE, 0xFF].into_iter().chain(html.encode_utf16().flat_map(u16::to_be_bytes)).collect();
        assert_eq!(html_text(&be), html);
        // Not UTF-8, an odd UTF-16, a lone surrogate, nothing: no HTML.
        assert_eq!(html_text(&[0xC3, 0x28]), "");
        assert_eq!(html_text(&[0xFF, 0xFE, 0x41]), "");
        // Whole pairs and one byte left over: no HTML, never the pairs with the byte dropped (follow-up 2, FP6).
        assert_eq!(html_text(&[0xFF, 0xFE, 0x41, 0x00, 0x42]), "");
        assert_eq!(html_text(&[0xFE, 0xFF, 0x00, 0x41, 0x42]), "");
        assert_eq!(html_text(&[0xFF, 0xFE, 0x00, 0xD8]), "");
        assert_eq!(html_text(&[]), "");
    }

    #[test]
    fn html_over_the_limit_is_no_html() {
        assert_eq!(html_text(&vec![b'a'; HTML_MAX_BYTES]).len(), HTML_MAX_BYTES);
        assert_eq!(html_text(&vec![b'a'; HTML_MAX_BYTES + 1]), "");
    }

    #[test]
    fn formats_are_text_and_html_and_neither_is_a_refusal() {
        assert_eq!(formats_answer(Some("a".into()), b"<b>a</b>"), Ok(ClipboardFormats { plain: "a".into(), html: "<b>a</b>".into() }));
        assert_eq!(formats_answer(None, b"<img>"), Ok(ClipboardFormats { plain: String::new(), html: "<img>".into() }));
        assert_eq!(formats_answer(Some(String::new()), b""), Ok(ClipboardFormats { plain: String::new(), html: String::new() }));
        assert!(formats_answer(None, b"").is_err());
        assert!(formats_answer(None, &[0xC3, 0x28]).is_err());
    }

    #[test]
    fn text_is_the_answer_and_no_text_is_a_refusal() {
        assert_eq!(answer(Some("from Firefox".into())), Ok("from Firefox".into()));
        assert_eq!(answer(Some(String::new())), Ok(String::new()));
        assert!(answer(None).is_err());
    }
}
