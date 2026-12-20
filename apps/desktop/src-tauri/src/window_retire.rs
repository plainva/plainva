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
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime};

/// How long a hidden window waits before it is destroyed: on macOS 500 ms;
/// elsewhere there is no wait, the window is destroyed at once.
#[cfg(target_os = "macos")]
pub const RETIRE_WAIT: Option<Duration> = Some(Duration::from_millis(500));
#[cfg(not(target_os = "macos"))]
pub const RETIRE_WAIT: Option<Duration> = None;

/// The labels of windows that are hidden and wait to be destroyed.
#[derive(Default)]
pub struct Retiring(Mutex<HashSet<String>>);

impl Retiring {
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
fn settle(wait: Duration) {
    std::thread::sleep(wait);
}

/// Destroys the window with this label: on macOS hidden first and destroyed
/// after `settle`; elsewhere at once. A second call while it waits does
/// nothing. A window that is gone by then (the app exited) is left alone.
pub fn retire<R: Runtime>(app: &AppHandle<R>, label: &str) {
    retire_after(app, label, RETIRE_WAIT, |window| {
        let _ = window.destroy();
    });
}

/// `retire` with the wait and the destroy given: the tests run the macOS way on
/// every platform and see each destroy.
fn retire_after<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    wait: Option<Duration>,
    destroy: impl FnOnce(&tauri::WebviewWindow<R>) + Send + 'static,
) {
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let Some(wait) = wait else {
        destroy(&window);
        return;
    };
    if !app.state::<Retiring>().begin(label) {
        return;
    }
    let _ = window.hide();
    let handle = app.clone();
    let label = label.to_string();
    std::thread::spawn(move || {
        settle(wait);
        let inner = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            // Looked up again: a window that went meanwhile (the app exited,
            // something else destroyed it) is not touched.
            if let Some(window) = inner.get_webview_window(&label) {
                destroy(&window);
            }
            inner.state::<Retiring>().end(&label);
        });
    });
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

    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::WebviewWindowBuilder;

    fn app_with(labels: &[&str]) -> tauri::App<MockRuntime> {
        let app = mock_builder()
            .manage(Retiring::default())
            .build(mock_context(noop_assets()))
            .unwrap();
        for label in labels {
            WebviewWindowBuilder::new(&app, *label, Default::default())
                .build()
                .unwrap();
        }
        app
    }

    fn wait_until(what: impl Fn() -> bool) -> bool {
        for _ in 0..200 {
            if what() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        what()
    }

    const WAIT: Option<Duration> = Some(Duration::from_millis(300));
    /// Well inside the wait: a window destroyed by then was not waited for.
    const HALF_WAY: Duration = Duration::from_millis(150);

    type Destroyed = std::sync::Arc<Mutex<Vec<String>>>;

    /// A destroy that records which window it destroyed.
    type Destroy = Box<dyn FnOnce(&tauri::WebviewWindow<MockRuntime>) + Send>;

    fn recorder() -> (Destroyed, impl Fn() -> Destroy) {
        let seen: Destroyed = Default::default();
        let to = seen.clone();
        (seen, move || {
            let to = to.clone();
            Box::new(move |window: &tauri::WebviewWindow<MockRuntime>| {
                to.lock().unwrap().push(window.label().to_string())
            })
        })
    }

    fn destroyed(seen: &Destroyed) -> Vec<String> {
        seen.lock().unwrap().clone()
    }

    #[test]
    fn the_macos_way_hides_first_and_destroys_after_the_wait() {
        let app = app_with(&["main", CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let (seen, destroy) = recorder();
        retire_after(&handle, CAPTURE_WINDOW, WAIT, destroy());
        // Hidden at once: the mock runtime keeps no visibility; the native smoke on macOS shows it.
        assert!(
            handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "and waiting"
        );
        std::thread::sleep(HALF_WAY);
        assert!(
            destroyed(&seen).is_empty(),
            "not destroyed before the wait is over"
        );
        assert!(
            wait_until(|| !destroyed(&seen).is_empty()),
            "destroyed after the wait"
        );
        assert_eq!(
            destroyed(&seen),
            vec![CAPTURE_WINDOW.to_string()],
            "only this window"
        );
        assert!(
            !handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "its label is free again"
        );
    }

    #[test]
    fn a_second_close_while_it_waits_starts_nothing() {
        let app = app_with(&[CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let (seen, destroy) = recorder();
        retire_after(&handle, CAPTURE_WINDOW, WAIT, destroy());
        retire_after(&handle, CAPTURE_WINDOW, WAIT, destroy());
        assert!(wait_until(|| !handle
            .state::<Retiring>()
            .contains(CAPTURE_WINDOW)));
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(destroyed(&seen).len(), 1);
    }

    #[test]
    fn a_window_destroyed_during_the_wait_leaves_its_label_free() {
        // The app exits (Cmd+Q, the updater's restart) while the window waits.
        let app = app_with(&["main", CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let (_seen, destroy) = recorder();
        retire_after(&handle, CAPTURE_WINDOW, WAIT, destroy());
        handle
            .get_webview_window(CAPTURE_WINDOW)
            .unwrap()
            .destroy()
            .unwrap();
        handle
            .get_webview_window("main")
            .unwrap()
            .destroy()
            .unwrap();
        assert!(wait_until(|| !handle
            .state::<Retiring>()
            .contains(CAPTURE_WINDOW)));
    }

    #[test]
    fn with_the_central_window_hidden_the_capture_window_still_goes() {
        // The central window hidden into the tray; the capture window is the last one on screen.
        let app = app_with(&["main", CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        handle.get_webview_window("main").unwrap().hide().unwrap();
        let (seen, destroy) = recorder();
        retire_after(&handle, CAPTURE_WINDOW, WAIT, destroy());
        assert!(wait_until(|| !destroyed(&seen).is_empty()));
        assert_eq!(
            destroyed(&seen),
            vec![CAPTURE_WINDOW.to_string()],
            "the hidden central window is not touched"
        );
    }

    #[test]
    fn the_central_window_closed_by_the_way_out_is_retired_too() {
        let app = app_with(&["main"]);
        let handle = app.handle().clone();
        let (seen, destroy) = recorder();
        retire_after(&handle, "main", WAIT, destroy());
        std::thread::sleep(HALF_WAY);
        assert!(
            destroyed(&seen).is_empty(),
            "hidden first, destroyed only after the wait"
        );
        assert!(wait_until(|| destroyed(&seen) == vec!["main".to_string()]));
        // And the way out takes this way, not a destroy of its own (src/leave.rs, Then::CloseMain).
        let leave = include_str!("leave.rs");
        assert!(leave.contains("crate::window_retire::retire(&handle, MAIN);"));
        assert!(!leave.contains("main.destroy()"));
    }

    #[test]
    fn without_a_wait_the_window_is_destroyed_at_once() {
        let app = app_with(&[CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let (seen, destroy) = recorder();
        retire_after(&handle, CAPTURE_WINDOW, None, destroy());
        assert_eq!(destroyed(&seen), vec![CAPTURE_WINDOW.to_string()]);
        assert!(
            !handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "nothing waits"
        );
    }

    #[test]
    fn the_capture_label_is_the_one_the_page_side_uses() {
        let ts = include_str!("../../src/services/quickCapture.ts");
        assert!(ts.contains(&format!(
            "export const CAPTURE_WINDOW_LABEL = \"{CAPTURE_WINDOW}\";"
        )));
    }
}
