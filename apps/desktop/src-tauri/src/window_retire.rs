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
//! opener; the central page hands no label out twice in a run, not even after
//! it reloaded, `nextLabel` in `windowManager.ts`). The label waits until the
//! window is destroyed (`on_destroyed`), not only until its destroy is queued:
//! in between the window still exists, hidden. What the
//! window had to write it wrote before the close reached here — the guard,
//! the drafts and the way out run first, unchanged.
//!
//! Who retires: on macOS the backend, for every window whose close no page
//! handles (`close_here`) — the central window, the quick capture, and an
//! auxiliary window until the central page's handler for it is in place
//! (`window_closed_by_page`) or after that page reloaded or went. A window the
//! central page handles is retired by that handler after it wrote its drafts
//! (`window_retire`, refused for the central and the capture window). No Rust
//! way brings back a window that waits (`live_window`).
//!
//! Windows and Linux destroy at once, as before: their web views have no
//! such drawing area.
//!
//! Named limits (review of 2026-12-20):
//! - A main thread blocked for longer than the capture's opener waits (2 s,
//!   `quickCapture.ts`): the opener finds the hidden window and brings it
//!   forward, and it is destroyed after all. Its field is empty; the text was
//!   taken or kept before it closed.
//! - The central window's page runs on for the wait after the way out let it
//!   go: a capture shortcut in those 500 ms opens a capture window whose text
//!   nobody takes (it stays in the field, "quickCapture.failed").
//! - An auxiliary window restored under a saved label that waits to go right
//!   then is refused by Tauri ("could not restore a window").
//! - A `destroy` that fails leaves the window hidden for good; it fails only
//!   for a window that is gone already.
//! - Should `Destroyed` not come after a queued destroy, the label waits
//!   `DESTROYED_WITHIN` (10 s) and is then freed all the same: in those
//!   seconds no Rust opener brings the window back (`live_window`). The
//!   capture's shortcut is the one opener that does: after its 2 s it finds
//!   the hidden window by label (`quickCapture.ts`, the first limit above).
//!   Is the window still there
//!   after the deadline (hidden, its destroy queued and never run), an opener
//!   finds that old window and brings it forward. That is meant: an old
//!   window rather than none, and the label is never unusable for good.
//! - In the moment between the central page's handler being in place and the
//!   backend hearing of it, a close is retired twice over: the handler writes,
//!   and the backend may destroy the window 500 ms after the request.
//! - A claim (`window_closed_by_page`) that fails three times is reported and
//!   given up: the backend keeps that window's close, as before the handler
//!   was in place.
//! - After the central page reloaded, the new page takes over the auxiliary
//!   windows the old one opened (`adoptLiveAuxWindows` in `windowManager.ts`,
//!   review of 2026-12-20, F10). Left open is the gap until it has: a close
//!   in it is the backend's, and the guard's question is not asked.
//! - `restoreAuxWindows` skips the labels of windows that were taken over.
//!   Left open is a label whose window is retiring: it is neither taken over
//!   nor checked when a window is restored under it.
//! - At the app's exit, MCP and ACP programs end together, but a program that
//!   does not go waits out its grace period on the main thread (up to 4 s).

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime};

/// How long a hidden window waits before it is destroyed: on macOS 500 ms;
/// elsewhere there is no wait, the window is destroyed at once.
#[cfg(target_os = "macos")]
pub const RETIRE_WAIT: Option<Duration> = Some(Duration::from_millis(500));
#[cfg(not(target_os = "macos"))]
pub const RETIRE_WAIT: Option<Duration> = None;

/// The labels of windows that are hidden and wait to be destroyed, each with
/// the number of its retirement: a late fallback frees only the retirement it
/// belongs to, never a later one under the same label.
#[derive(Default)]
pub struct Retiring(Mutex<(u64, HashMap<String, u64>)>);

impl Retiring {
    /// Whether this retirement still waits under its label: a later one under
    /// the same label is not this one's to destroy or free.
    fn holds(&self, label: &str, number: u64) -> bool {
        self.0
            .lock()
            .map(|inner| inner.1.get(label) == Some(&number))
            .unwrap_or(false)
    }
    /// Starts a retirement; `None` when one waits under this label already.
    fn begin(&self, label: &str) -> Option<u64> {
        let mut inner = self.0.lock().ok()?;
        if inner.1.contains_key(label) {
            return None;
        }
        inner.0 += 1;
        let number = inner.0;
        inner.1.insert(label.to_string(), number);
        Some(number)
    }
    pub fn contains(&self, label: &str) -> bool {
        self.0
            .lock()
            .map(|inner| inner.1.contains_key(label))
            .unwrap_or(false)
    }
    pub fn end(&self, label: &str) {
        if let Ok(mut inner) = self.0.lock() {
            inner.1.remove(label);
        }
    }
    /// Ends this retirement if it still waits; a later one is left alone.
    fn end_if(&self, label: &str, number: u64) {
        if let Ok(mut inner) = self.0.lock() {
            if inner.1.get(label) == Some(&number) {
                inner.1.remove(label);
            }
        }
    }
}

/// How long a queued destroy may take before the label is freed anyway. Far
/// longer than a destroy takes: it is there for a `Destroyed` that never comes,
/// so that a label is never unusable for good (the capture window could not be
/// opened again until a restart).
const DESTROYED_WITHIN: Duration = Duration::from_secs(10);

/// Waits until a hidden window may be destroyed. A fixed wait for now; a signal
/// from WebKit that its last tree was presented would go here.
fn settle(wait: Duration) {
    std::thread::sleep(wait);
}

/// Destroys the window with this label: on macOS hidden first and destroyed
/// after `settle`; elsewhere at once. A second call while it waits does
/// nothing. A window that is gone by then (the app exited) is left alone.
pub fn retire<R: Runtime>(app: &AppHandle<R>, label: &str) {
    retire_after(app, label, RETIRE_WAIT, |window| window.destroy().is_ok());
}

/// `retire` with the wait and the destroy given: the tests run the macOS way on
/// every platform and see each destroy. `destroy` says whether the destroy was
/// queued.
fn retire_after<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    wait: Option<Duration>,
    destroy: impl FnOnce(&tauri::WebviewWindow<R>) -> bool + Send + 'static,
) {
    retire_after_with(app, label, wait, DESTROYED_WITHIN, destroy);
}

/// `retire_after` with the fallback's deadline given, for the tests.
fn retire_after_with<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    wait: Option<Duration>,
    within: Duration,
    destroy: impl FnOnce(&tauri::WebviewWindow<R>) -> bool + Send + 'static,
) {
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let Some(wait) = wait else {
        let _ = destroy(&window);
        return;
    };
    let Some(number) = app.state::<Retiring>().begin(label) else {
        return;
    };
    let _ = window.hide();
    let handle = app.clone();
    let label = label.to_string();
    std::thread::spawn(move || {
        settle(wait);
        let inner = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            // Looked up again: a window that went meanwhile (the app exited,
            // something else destroyed it) is not touched. Nor one that is not
            // this retirement's any more: had the window gone and a new one
            // under its label begun its own retirement in these 500 ms, the
            // label would name that window (review of 2026-12-21, F-N2).
            if !inner.state::<Retiring>().holds(&label, number) {
                return;
            }
            let queued = inner
                .get_webview_window(&label)
                .is_some_and(|window| destroy(&window));
            // A queued destroy keeps the label waiting until the window is
            // gone (`on_destroyed`): in between it still exists, hidden, and an
            // opener that found it would bring forward a window that vanishes
            // (review of 2026-12-20, F9). Nothing queued: free it now.
            if !queued {
                inner.state::<Retiring>().end_if(&label, number);
                return;
            }
            // The fallback: should `Destroyed` never come, the label is freed
            // after `within` all the same (review of 2026-12-20, on F9).
            let late = inner.clone();
            std::thread::spawn(move || {
                std::thread::sleep(within);
                let last = late.clone();
                let _ = late.run_on_main_thread(move || {
                    last.state::<Retiring>().end_if(&label, number);
                });
            });
        });
    });
}

/// The auxiliary windows whose close the central window's page handles
/// (`windowManager.ts`): its handler writes their drafts and then retires them
/// itself (`window_retire`). Registered once that handler is in place, and
/// forgotten when the central page reloads or goes — its handlers go with it.
#[derive(Default)]
pub struct ClosedByPage(Mutex<HashSet<String>>);

impl ClosedByPage {
    fn add(&self, label: &str) {
        if let Ok(mut set) = self.0.lock() {
            set.insert(label.to_string());
        }
    }
    fn contains(&self, label: &str) -> bool {
        self.0
            .lock()
            .map(|set| set.contains(label))
            .unwrap_or(false)
    }
    fn remove(&self, label: &str) {
        if let Ok(mut set) = self.0.lock() {
            set.remove(label);
        }
    }
    fn clear(&self) {
        if let Ok(mut set) = self.0.lock() {
            set.clear();
        }
    }
}

/// Whether a close request of this window is retired here. On macOS every
/// window whose close no page handles: the central one, the quick capture,
/// and an auxiliary window while the central page's handler is not in place
/// (just opened, the central page reloading, or the central window gone).
/// Elsewhere none: the native close stays.
pub fn close_here<R: Runtime>(app: &AppHandle<R>, label: &str, on_macos: bool) -> bool {
    on_macos
        && !app
            .try_state::<ClosedByPage>()
            .is_some_and(|by_page| by_page.contains(label))
}

/// A window was destroyed: its label is free, and with the central window the
/// handlers of its page are gone.
pub fn on_destroyed<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(retiring) = app.try_state::<Retiring>() {
        retiring.end(label);
    }
    let Some(by_page) = app.try_state::<ClosedByPage>() else {
        return;
    };
    if label == crate::tray::MAIN_WINDOW {
        by_page.clear();
    } else {
        by_page.remove(label);
    }
}

/// A page starts loading: when it is the central one, its close handlers are gone.
pub fn on_page_loading<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if label == crate::tray::MAIN_WINDOW {
        if let Some(by_page) = app.try_state::<ClosedByPage>() {
            by_page.clear();
        }
    }
}

/// The window under this label, unless it waits to be destroyed: an opener
/// does not bring back a window that is about to go (a note link, the tray, a
/// second launch in the moment after the central window was closed).
pub fn live_window<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<tauri::WebviewWindow<R>> {
    if app
        .try_state::<Retiring>()
        .is_some_and(|retiring| retiring.contains(label))
    {
        return None;
    }
    app.get_webview_window(label)
}

/// The quick capture's label (`src/services/quickCapture.ts`, held equal by a test).
pub const CAPTURE_WINDOW: &str = "capture-main";

/// Whether a page may retire or claim the window under this label: only the
/// central page, and only for an auxiliary window. The central window goes by
/// the way out (`src/leave.rs`), the capture window by its own close.
fn page_may_handle(caller: &str, label: &str) -> bool {
    caller == crate::tray::MAIN_WINDOW
        && label != crate::tray::MAIN_WINDOW
        && label != CAPTURE_WINDOW
}

/// Destroys an auxiliary window the central page's handler closes.
#[tauri::command]
pub fn window_retire<R: Runtime>(
    app: AppHandle<R>,
    webview: tauri::Webview<R>,
    label: String,
) -> Result<(), String> {
    retire_from_page(&app, webview.label(), &label, retire)
}

/// `window_retire` for a caller's label; `retire` given, so the tests see it.
fn retire_from_page<R: Runtime>(
    app: &AppHandle<R>,
    caller: &str,
    label: &str,
    retire: impl FnOnce(&AppHandle<R>, &str),
) -> Result<(), String> {
    if !page_may_handle(caller, label) {
        return Err("this window is not closed from a page".into());
    }
    retire(app, label);
    Ok(())
}

/// The central page's handler for this auxiliary window is in place.
#[tauri::command]
pub fn window_closed_by_page<R: Runtime>(
    app: AppHandle<R>,
    webview: tauri::Webview<R>,
    label: String,
) -> Result<(), String> {
    claim_from_page(&app, webview.label(), &label)
}

/// `window_closed_by_page` for a caller's label: a window that is gone is not
/// claimed (its label would keep a claim for the next window under it).
fn claim_from_page<R: Runtime>(app: &AppHandle<R>, caller: &str, label: &str) -> Result<(), String> {
    if !page_may_handle(caller, label) {
        return Err("this window is not closed from a page".into());
    }
    if app.get_webview_window(label).is_some() {
        app.state::<ClosedByPage>().add(label);
    }
    Ok(())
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
        assert!(retiring.begin("capture-main").is_some());
        assert!(retiring.contains("capture-main"));
        assert!(
            retiring.begin("capture-main").is_none(),
            "a second close while it waits starts nothing"
        );
        retiring.end("capture-main");
        assert!(!retiring.contains("capture-main"));
        assert!(retiring.begin("capture-main").is_some());
    }

    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::WebviewWindowBuilder;

    fn app_with(labels: &[&str]) -> tauri::App<MockRuntime> {
        let app = mock_builder()
            .manage(Retiring::default())
            .manage(ClosedByPage::default())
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
    type Destroy = Box<dyn FnOnce(&tauri::WebviewWindow<MockRuntime>) -> bool + Send>;

    fn recorder() -> (Destroyed, impl Fn() -> Destroy) {
        let seen: Destroyed = Default::default();
        let to = seen.clone();
        (seen, move || {
            let to = to.clone();
            Box::new(move |window: &tauri::WebviewWindow<MockRuntime>| {
                to.lock().unwrap().push(window.label().to_string());
                true
            })
        })
    }

    fn destroyed(seen: &Destroyed) -> Vec<String> {
        seen.lock().unwrap().clone()
    }

    #[test]
    fn on_macos_every_window_no_page_closes_is_retired_here() {
        let app = app_with(&["main", CAPTURE_WINDOW, "aux-note-1"]);
        let handle = app.handle().clone();
        for label in ["main", CAPTURE_WINDOW, "aux-note-1"] {
            assert!(
                close_here(&handle, label, true),
                "{label}: no page closes it yet"
            );
            assert!(
                !close_here(&handle, label, false),
                "{label}: elsewhere the native close stays"
            );
        }
        handle.state::<ClosedByPage>().add("aux-note-1");
        assert!(
            !close_here(&handle, "aux-note-1", true),
            "the central page's handler closes it"
        );
        // The central page reloads: its handlers are gone, the backend takes the window again.
        on_page_loading(&handle, "aux-note-1");
        assert!(
            !close_here(&handle, "aux-note-1", true),
            "another page loading changes nothing"
        );
        on_page_loading(&handle, "main");
        assert!(close_here(&handle, "aux-note-1", true));
        // The central window goes: the same.
        handle.state::<ClosedByPage>().add("aux-note-1");
        on_destroyed(&handle, "main");
        assert!(close_here(&handle, "aux-note-1", true));
    }

    #[test]
    fn a_destroyed_window_frees_its_label_and_its_claim() {
        let app = app_with(&["aux-note-1"]);
        let handle = app.handle().clone();
        assert!(handle.state::<Retiring>().begin("aux-note-1").is_some());
        handle.state::<ClosedByPage>().add("aux-note-1");
        handle.state::<ClosedByPage>().add("aux-note-2");
        on_destroyed(&handle, "aux-note-1");
        assert!(
            !handle.state::<Retiring>().contains("aux-note-1"),
            "an opener need not wait for it"
        );
        assert!(close_here(&handle, "aux-note-1", true));
        assert!(
            !close_here(&handle, "aux-note-2", true),
            "another window's claim stays"
        );
    }

    #[test]
    fn the_events_reach_the_retiring_state() {
        // src/lib.rs hands every close request, destruction and page load to this module.
        let lib = include_str!("lib.rs");
        assert!(lib.contains("window_retire::close_here(window.app_handle(), window.label(), cfg!(target_os = \"macos\"))"));
        assert!(lib.contains("window_retire::retire(window.app_handle(), window.label());"));
        assert!(lib.contains("window_retire::on_destroyed(window.app_handle(), window.label());"));
        assert!(
            lib.contains("window_retire::on_page_loading(webview.app_handle(), webview.label());")
        );
        assert!(lib.contains(".manage(window_retire::ClosedByPage::default())"));
    }

    #[test]
    fn only_the_central_page_hands_over_and_only_an_auxiliary_window() {
        assert!(page_may_handle("main", "aux-note-1"));
        assert!(
            !page_may_handle("main", "main"),
            "the central window goes by the way out"
        );
        assert!(!page_may_handle("main", CAPTURE_WINDOW));
        assert!(
            !page_may_handle(CAPTURE_WINDOW, "aux-note-1"),
            "no other page"
        );
        assert!(!page_may_handle("aux-note-2", "aux-note-1"));
    }

    #[test]
    fn the_commands_ask_for_the_caller_the_webview_is() {
        // Review of 2026-12-20, F16: the caller is the web view that invoked,
        // never a label the page names.
        // Only the code above the tests: the lines looked for stand in this
        // test as well, so the whole file always held them (review of
        // 2026-12-21, F-N1).
        let source = include_str!("window_retire.rs");
        let code = source.split(concat!("#[cfg", "(test)]")).next().unwrap();
        assert!(code.len() < source.len(), "the tests are cut off");
        assert!(code.contains("retire_from_page(&app, webview.label(), &label, retire)"));
        assert!(code.contains("claim_from_page(&app, webview.label(), &label)"));
    }

    #[test]
    fn only_the_central_page_retires_an_auxiliary_window() {
        let app = app_with(&["main", "aux-note-1", CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let seen: Destroyed = Default::default();
        let to = seen.clone();
        let record = move |_: &AppHandle<MockRuntime>, label: &str| to.lock().unwrap().push(label.to_string());
        assert!(retire_from_page(&handle, "aux-note-1", "aux-note-1", record.clone()).is_err());
        assert!(retire_from_page(&handle, "main", CAPTURE_WINDOW, record.clone()).is_err());
        assert!(retire_from_page(&handle, "main", "main", record.clone()).is_err());
        assert!(destroyed(&seen).is_empty(), "nothing refused is retired");
        assert!(retire_from_page(&handle, "main", "aux-note-1", record).is_ok());
        assert_eq!(destroyed(&seen), vec!["aux-note-1".to_string()]);
    }

    #[test]
    fn a_claim_holds_only_for_a_window_that_is_there() {
        let app = app_with(&["main", "aux-note-1"]);
        let handle = app.handle().clone();
        assert!(claim_from_page(&handle, "aux-note-1", "aux-note-1").is_err());
        assert!(close_here(&handle, "aux-note-1", true), "refused: nothing claimed");
        assert!(claim_from_page(&handle, "main", "aux-note-9").is_ok());
        assert!(close_here(&handle, "aux-note-9", true), "no such window: nothing claimed");
        assert!(claim_from_page(&handle, "main", "aux-note-1").is_ok());
        assert!(!close_here(&handle, "aux-note-1", true), "claimed");
    }

    #[test]
    fn a_window_that_waits_to_go_is_brought_back_by_no_opener() {
        let app = app_with(&["main"]);
        let handle = app.handle().clone();
        assert!(live_window(&handle, "main").is_some());
        assert!(handle.state::<Retiring>().begin("main").is_some());
        assert!(live_window(&handle, "main").is_none());
        // Every Rust way that shows the central window asks for it this way.
        for (file, source) in [
            ("lib.rs", include_str!("lib.rs")),
            ("note_links.rs", include_str!("note_links.rs")),
            ("tray.rs", include_str!("tray.rs")),
            ("window_state.rs", include_str!("window_state.rs")),
        ] {
            let lines: Vec<&str> = source.lines().collect();
            for (i, line) in lines.iter().enumerate() {
                if line.contains("get_webview_window(") {
                    let next = lines[i + 1..(i + 4).min(lines.len())].join("\n");
                    assert!(
                        !next.contains(".show()"),
                        "{file}:{}: shows a window that may wait to go",
                        i + 1
                    );
                }
            }
        }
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
        std::thread::sleep(Duration::from_millis(50));
        assert!(
            handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "the destroy is queued, the window not gone yet: it still waits"
        );
        assert!(
            live_window(&handle, CAPTURE_WINDOW).is_none(),
            "and no opener brings it back"
        );
        on_destroyed(&handle, CAPTURE_WINDOW);
        assert!(
            !handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "gone: its label is free again"
        );
    }

    #[test]
    fn a_destroyed_that_never_comes_frees_the_label_after_the_deadline() {
        let app = app_with(&[CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let (seen, destroy) = recorder();
        let within = Duration::from_millis(600);
        retire_after_with(&handle, CAPTURE_WINDOW, WAIT, within, destroy());
        assert!(wait_until(|| !destroyed(&seen).is_empty()));
        std::thread::sleep(Duration::from_millis(200));
        assert!(
            handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "inside the deadline it still waits"
        );
        assert!(
            wait_until(|| !handle.state::<Retiring>().contains(CAPTURE_WINDOW)),
            "no `Destroyed` came: the label is free all the same"
        );
        // The recorder destroyed nothing: the old window is still there, and
        // an opener finds it and brings it forward. Meant so: an old window
        // rather than none.
        assert!(
            live_window(&handle, CAPTURE_WINDOW).is_some(),
            "after the deadline the old window is found again"
        );
    }

    #[test]
    fn the_fallback_of_an_earlier_retirement_leaves_a_later_one_alone() {
        let app = app_with(&[CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let (seen, destroy) = recorder();
        let within = Duration::from_millis(600);
        retire_after_with(&handle, CAPTURE_WINDOW, WAIT, within, destroy());
        assert!(wait_until(|| !destroyed(&seen).is_empty()));
        // Gone, and a new window under the label is closed in its turn.
        on_destroyed(&handle, CAPTURE_WINDOW);
        let later = handle.state::<Retiring>().begin(CAPTURE_WINDOW);
        assert!(later.is_some());
        std::thread::sleep(Duration::from_millis(900));
        assert!(
            handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "the earlier fallback did not free the later retirement"
        );
        handle.state::<Retiring>().end_if(CAPTURE_WINDOW, later.unwrap());
        assert!(!handle.state::<Retiring>().contains(CAPTURE_WINDOW));
    }

    #[test]
    fn a_retirement_overtaken_under_its_label_destroys_and_frees_nothing() {
        // Review of 2026-12-21, F-N2: the window went by another hand while it
        // waited, and a new window under its label began its own retirement.
        let app = app_with(&[CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let (seen, destroy) = recorder();
        retire_after(&handle, CAPTURE_WINDOW, WAIT, destroy());
        std::thread::sleep(HALF_WAY);
        on_destroyed(&handle, CAPTURE_WINDOW);
        let later = handle.state::<Retiring>().begin(CAPTURE_WINDOW);
        assert!(later.is_some());
        std::thread::sleep(Duration::from_millis(500));
        assert!(
            destroyed(&seen).is_empty(),
            "the earlier wait does not destroy the later window"
        );
        assert!(
            handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "nor free the later retirement"
        );
        handle.state::<Retiring>().end_if(CAPTURE_WINDOW, later.unwrap());
    }

    #[test]
    fn a_destroy_that_fails_frees_the_label_at_once() {
        let app = app_with(&[CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let tried: Destroyed = Default::default();
        let to = tried.clone();
        retire_after(&handle, CAPTURE_WINDOW, WAIT, move |window| {
            to.lock().unwrap().push(window.label().to_string());
            false
        });
        assert!(wait_until(|| !destroyed(&tried).is_empty()));
        assert!(
            wait_until(|| !handle.state::<Retiring>().contains(CAPTURE_WINDOW)),
            "nothing will go: the label is free"
        );
    }

    #[test]
    fn a_second_close_while_it_waits_starts_nothing() {
        let app = app_with(&[CAPTURE_WINDOW]);
        let handle = app.handle().clone();
        let (seen, destroy) = recorder();
        retire_after(&handle, CAPTURE_WINDOW, WAIT, destroy());
        retire_after(&handle, CAPTURE_WINDOW, WAIT, destroy());
        assert!(wait_until(|| !destroyed(&seen).is_empty()));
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
        // What src/lib.rs does on `WindowEvent::Destroyed` (the mock runtime
        // sends no such event).
        on_destroyed(&handle, CAPTURE_WINDOW);
        assert!(!handle.state::<Retiring>().contains(CAPTURE_WINDOW));
        std::thread::sleep(Duration::from_millis(500));
        assert!(
            !handle.state::<Retiring>().contains(CAPTURE_WINDOW),
            "the end of the wait does not take the label again"
        );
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
