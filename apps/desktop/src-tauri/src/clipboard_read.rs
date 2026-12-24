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
//! What it does, and nothing more: it reads the clipboard's text (no HTML, no image, no file list),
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
    fn text_is_the_answer_and_no_text_is_a_refusal() {
        assert_eq!(answer(Some("from Firefox".into())), Ok("from Firefox".into()));
        assert_eq!(answer(Some(String::new())), Ok(String::new()));
        assert!(answer(None).is_err());
    }
}
