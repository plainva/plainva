//! A window on macOS is hidden first and destroyed a moment later (finding
//! 2026-12-19).
//!
//! Native smoke run 50455623716: about 120 ms after the second capture window
//! of S4b was closed (its page loaded, a real click on its x), the app died on
//! its main thread in WebKit's
//! `RemoteLayerTreeDrawingAreaProxyMac::didCommitLayerTree` (SIGSEGV at 0x10):
//! a layer tree the page's content process had sent arrived after the web view
//! it was drawn for was torn down. No Plainva code on the stack; the same way
//! out as in 0.9.3, for every window that is destroyed while the app runs on.
//!
//! So on macOS a window is not destroyed at once. It is hidden (`orderOut`):
//! a page that is not visible stops committing layers. It is destroyed
//! `RETIRE_WAIT` later, when a tree sent before the hide has landed. That
//! makes the crash rarer; it does not prove it gone — WebKit gives no public
//! signal for "nothing is in flight". `settle` is the one place such a signal
//! could take the fixed wait's place.
//!
//! While it waits the window is in `Retiring`: no opener may bring it back or
//! build a window under its label (`window_retiring`, asked by the capture's
//! opener; every other window has a label used once per process). What the
//! window had to write it wrote before the close reached here — the guard,
//! the drafts and the way out run first, unchanged.
//!
//! Windows and Linux destroy at once, as before: their web views have no
//! such drawing area.

use std::collections::HashSet;
use std::sync::Mutex;
#[cfg(target_os = "macos")]
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime};

/// How long a hidden window waits before it is destroyed (macOS).
#[cfg(target_os = "macos")]
pub const RETIRE_WAIT: Duration = Duration::from_millis(500);

/// The labels of windows that are hidden and wait to be destroyed.
#[derive(Default)]
pub struct Retiring(Mutex<HashSet<String>>);

impl Retiring {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn begin(&self, label: &str) -> bool {
        self.0
            .lock()
            .map(|mut set| set.insert(label.to_string()))
            .unwrap_or(false)
    }
    pub fn contains(&self, label: &str) -> bool {
        self.0
            .lock()
            .map(|set| set.contains(label))
            .unwrap_or(false)
    }
    pub fn end(&self, label: &str) {
        if let Ok(mut set) = self.0.lock() {
            set.remove(label);
        }
    }
}

/// Waits until a hidden window may be destroyed. A fixed wait for now; a signal
/// from WebKit that its last tree was presented would go here.
#[cfg(target_os = "macos")]
fn settle() {
    std::thread::sleep(RETIRE_WAIT);
}

/// Destroys the window with this label: on macOS hidden first and destroyed
/// after `settle`; elsewhere at once. A second call while it waits does
/// nothing. A window that is gone by then (the app exited) is left alone.
pub fn retire<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    #[cfg(target_os = "macos")]
    {
        if !app.state::<Retiring>().begin(label) {
            return;
        }
        let _ = window.hide();
        let handle = app.clone();
        let label = label.to_string();
        std::thread::spawn(move || {
            settle();
            let inner = handle.clone();
            let _ = handle.run_on_main_thread(move || match inner.get_webview_window(&label) {
                Some(window) => {
                    if window.destroy().is_err() {
                        inner.state::<Retiring>().end(&label);
                    }
                }
                None => inner.state::<Retiring>().end(&label),
            });
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window.destroy();
    }
}

/// Whether a close of this window is retired here rather than left to the
/// native close: the windows no page script closes. The central one and the
/// quick capture; an auxiliary window is closed by the central window's
/// handler, which retires it itself (`window_retire`).
pub fn closes_natively(label: &str) -> bool {
    label == crate::tray::MAIN_WINDOW || label == CAPTURE_WINDOW
}

/// The quick capture's label (`src/services/quickCapture.ts`, held equal by a test).
pub const CAPTURE_WINDOW: &str = "capture-main";

/// Destroys a window the page side closes (an auxiliary window's handler).
#[tauri::command]
pub fn window_retire<R: Runtime>(app: AppHandle<R>, label: String) {
    retire(&app, &label);
}

/// Whether the window with this label is hidden and waiting to be destroyed:
/// an opener then waits for it to go instead of bringing it back.
#[tauri::command]
pub fn window_retiring<R: Runtime>(app: AppHandle<R>, label: String) -> bool {
    app.state::<Retiring>().contains(&label)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_label_waits_once_and_is_free_again_when_it_ends() {
        let retiring = Retiring::default();
        assert!(retiring.begin("capture-main"));
        assert!(retiring.contains("capture-main"));
        assert!(
            !retiring.begin("capture-main"),
            "a second close while it waits starts nothing"
        );
        retiring.end("capture-main");
        assert!(!retiring.contains("capture-main"));
        assert!(retiring.begin("capture-main"));
    }

    #[test]
    fn only_the_windows_no_page_closes_are_retired_natively() {
        assert!(closes_natively("main"));
        assert!(closes_natively("capture-main"));
        assert!(!closes_natively("aux-note-1"));
    }

    #[test]
    fn the_capture_label_is_the_one_the_page_side_uses() {
        let ts = include_str!("../../src/services/quickCapture.ts");
        assert!(ts.contains(&format!(
            "export const CAPTURE_WINDOW_LABEL = \"{CAPTURE_WINDOW}\";"
        )));
    }
}
