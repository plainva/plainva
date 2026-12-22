//! Print / save as PDF on macOS (issues #6 and #209), and the print-to-file
//! hook of the native smoke.
//!
//! WKWebView ignores the page's `window.print()`, so the page asks this
//! module to run the print operation of the web view (`print_webview`). The
//! page shows the note to print in a print-only host while the operation
//! runs (`src/services/printView.ts`), and the operation draws the pages
//! late: AppKit renders the preview while the print panel is open, and the
//! job itself again when the person saves or prints (WebKit's
//! `WKPrintingView`, `drawPagesToPDF` on the printing thread). The page may
//! therefore take the host down only when the operation has really ended.
//! That is what this command answers: it returns when AppKit calls the
//! operation's `didRunSelector` — saved, printed or cancelled — and never
//! earlier.
//!
//! Every print carries the page's ticket (a fresh id per print). A second
//! print while one runs asks `print_in_progress` about the earlier ticket
//! first, and the answer is "over" only when that is proven: AppKit called
//! the operation's `didRunSelector` (the answer was lost on the way to the
//! page), or AppKit released the operation without ever calling it (a weak
//! reference, read on the main thread only, tells). Everything else is
//! "running": the panel open, the job rendering after the panel has closed
//! (no sheet then, so the sheet decides nothing), a ticket this side has not
//! seen yet (a second print right after the first, before its operation has
//! started), or a question that cannot be answered. Only an earlier print
//! that is over is let go by the page, and this side refuses to start an
//! operation at a window where one still runs (`runs_at`), whoever asks — so
//! two jobs never render from one page. Known limit: an operation that AppKit
//! keeps without ever answering keeps the print running, and further prints
//! do nothing until the page reloads — as before 0.9.4.
//!
//! Each print runs on a copy of the shared settings, so the smoke's file
//! target never reaches them. What the person chooses in the panel holds for
//! that print only: the next one starts from the shared settings again.
//! Handing the choices on with `setSharedPrintInfo` after the run was tried
//! and did not carry over — the shared settings were back to their defaults
//! at the next print (native smoke run `50698985174`, 2026-12-21).
//!
//! The smoke (`wdio/print.e2e.ts`, cargo feature `print-smoke`) names a PDF
//! file (`smoke_print_to_file`); the same operation then saves there —
//! without panels after a pause that stands for the time a person spends in
//! the panel, or with the panel, which the smoke confirms after that time.
//! Without that feature nothing in a build can print anywhere but through
//! the system's own panel.

use serde::Serialize;

/// How a print operation ended.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct PrintRun {
    /// The job ran (saved or printed); false when the person cancelled.
    pub completed: bool,
}

/// What this side knows of one print's operation.
#[derive(Debug, Clone, Copy)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct OperationState {
    /// AppKit called the operation's `didRunSelector`.
    answered: bool,
    /// AppKit still holds the operation (the delegate's weak reference loads).
    alive: bool,
}

/// Whether a print still runs, true unless it is proven over: its operation
/// answered, or AppKit released it without answering. `state` is `None` when
/// no delegate carries the ticket; then it is over only if it answered before
/// (`answered_before`), and running when it is not known — a second print
/// right after the first, before its operation has started.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn still_runs(state: Option<OperationState>, answered_before: bool) -> bool {
    match state {
        Some(state) => !state.answered && state.alive,
        None => !answered_before,
    }
}

#[cfg(feature = "print-smoke")]
pub mod smoke {
    //! Print to a file — the native smoke only.
    // Only the macOS print reads the target and the log; the smoke builds
    // with this feature on macOS alone (native-smoke.yml).
    #![cfg_attr(not(target_os = "macos"), allow(dead_code))]
    use std::path::PathBuf;
    use std::sync::Mutex;
    use tokio::sync::oneshot;

    #[derive(Debug, Clone)]
    pub struct Target {
        pub path: PathBuf,
        /// How long "the person" stays in the panel before the job runs.
        pub dwell_ms: u64,
        /// Show the print panel, and confirm it after the dwell.
        pub panel: bool,
        /// Show the progress panel while the job renders, as a real print does.
        pub progress: bool,
    }

    #[derive(Debug, Clone, Copy, Default)]
    pub struct Options {
        /// The next operation's answer is held back, as if AppKit never called.
        pub hold_answer: bool,
    }

    static TARGET: Mutex<Option<Target>> = Mutex::new(None);
    static OPTIONS: Mutex<Options> = Mutex::new(Options { hold_answer: false });
    /// Answers held back (`hold_answer`), until the smoke lets them go.
    static HELD: Mutex<Vec<oneshot::Sender<bool>>> = Mutex::new(Vec::new());
    /// What the native side saw of the smoke's prints, for the spec's report.
    static LOG: Mutex<Vec<String>> = Mutex::new(Vec::new());

    pub fn note(line: impl Into<String>) {
        if let Ok(mut log) = LOG.lock() {
            log.push(line.into());
        }
    }

    pub fn log() -> Vec<String> {
        LOG.lock().map(|log| log.clone()).unwrap_or_default()
    }

    pub fn target() -> Option<Target> {
        TARGET.lock().ok().and_then(|t| t.clone())
    }

    pub fn set(path: String, dwell_ms: u64, panel: bool, progress: bool) -> Result<(), String> {
        let mut target = TARGET.lock().map_err(|e| e.to_string())?;
        *target = Some(Target { path: PathBuf::from(path), dwell_ms, panel, progress });
        Ok(())
    }

    pub fn set_options(options: Options) -> Result<(), String> {
        *OPTIONS.lock().map_err(|e| e.to_string())? = options;
        Ok(())
    }

    /// The options for the operation that starts now; they hold for it alone.
    pub fn take_options() -> Options {
        OPTIONS.lock().map(|mut o| std::mem::take(&mut *o)).unwrap_or_default()
    }

    pub fn hold(answer: oneshot::Sender<bool>) {
        if let Ok(mut held) = HELD.lock() {
            held.push(answer);
        }
    }

    /// Drops the held answers: their prints end "without an answer".
    pub fn release_held() -> usize {
        HELD.lock().map(|mut held| held.drain(..).count()).unwrap_or(0)
    }
}

/// The next prints go to `path`, after `dwell_ms` — with the print panel,
/// confirmed after the dwell, when `panel` is true, and with the progress
/// panel while the job renders when `progress` is true — in a build with the
/// `print-smoke` feature. Every other build refuses, so a page can never send
/// a print anywhere but through the system's panel.
#[tauri::command]
pub fn smoke_print_to_file(path: String, dwell_ms: u64, panel: Option<bool>, progress: Option<bool>) -> Result<(), String> {
    #[cfg(feature = "print-smoke")]
    return smoke::set(path, dwell_ms, panel.unwrap_or(false), progress.unwrap_or(false));
    #[cfg(not(feature = "print-smoke"))]
    {
        let _ = (path, dwell_ms, panel, progress);
        Err("printing to a file is only in the smoke build".into())
    }
}

/// For the next print only: hold its answer back — in a smoke build only.
#[tauri::command]
pub fn smoke_print_options(hold_answer: bool) -> Result<(), String> {
    #[cfg(feature = "print-smoke")]
    return smoke::set_options(smoke::Options { hold_answer });
    #[cfg(not(feature = "print-smoke"))]
    {
        let _ = hold_answer;
        Err("print options are only in the smoke build".into())
    }
}

/// Lets the held answers go (their prints end without an answer); returns
/// how many there were — in a smoke build only.
#[tauri::command]
pub fn smoke_print_release_held() -> Result<usize, String> {
    #[cfg(feature = "print-smoke")]
    return Ok(smoke::release_held());
    #[cfg(not(feature = "print-smoke"))]
    Err("held print answers are only in the smoke build".into())
}

/// What the native side saw of the smoke's prints — in a smoke build only.
#[tauri::command]
pub fn smoke_print_log() -> Result<Vec<String>, String> {
    #[cfg(feature = "print-smoke")]
    return Ok(smoke::log());
    #[cfg(not(feature = "print-smoke"))]
    Err("the print log is only in the smoke build".into())
}

/// Whether the print with `ticket` still runs: on macOS, true unless it is
/// proven over — AppKit answered for its operation, or released it without
/// an answer (module comment). Asked by the page before a second print
/// (src/services/printView.ts); false lets the earlier print go, an error
/// counts as running. Without a ticket (the smoke's question): whether any
/// print of the app runs. Other platforms print with `window.print()`, which
/// blocks the page: false.
#[tauri::command]
pub async fn print_in_progress(webview_window: tauri::WebviewWindow, ticket: Option<String>) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let running = mac::in_progress(&webview_window, ticket).await;
        #[cfg(feature = "print-smoke")]
        smoke::note(format!("mac: in progress {running:?}"));
        running
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview_window, ticket);
        Ok(false)
    }
}

/// Prints the web view on macOS, where WKWebView ignores `window.print()`
/// (issue #6), and answers when the print operation has ENDED — the job
/// saved or printed, or the panel cancelled. AppKit renders the job when the
/// person confirms, from the page as it is then: the page keeps its print
/// host until this answers (issue #209; until 0.9.3 the command answered
/// when the panel opened, and the page removed the host after 60 s).
///
/// In a smoke build with a file target, the panel is left out and the job
/// starts after the dwell — the operation, its end and the page's host are
/// the same as in a real print.
#[tauri::command]
pub async fn print_webview(webview_window: tauri::WebviewWindow, ticket: String) -> Result<PrintRun, String> {
    #[cfg(target_os = "macos")]
    {
        #[cfg(feature = "print-smoke")]
        if let Some(target) = smoke::target() {
            let dwell = std::time::Duration::from_millis(target.dwell_ms);
            smoke::note(format!("mac: print to {} after {} ms, panel {}", target.path.display(), target.dwell_ms, target.panel));
            if target.panel {
                // The person stays `dwell` in the open panel, then saves.
                let window = webview_window.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(dwell).await;
                    let asked = window.with_webview(|webview| {
                        let confirmed = unsafe { mac::end_sheet(webview.ns_window(), true) };
                        smoke::note(format!("mac: panel confirmed {confirmed}"));
                    });
                    if let Err(e) = asked {
                        smoke::note(format!("mac: panel not reached: {e}"));
                    }
                    // A sheet still open later (the panel did not take the
                    // confirmation, or an alert followed) is cancelled, so the
                    // window is free for the specs after this one.
                    tokio::time::sleep(std::time::Duration::from_secs(15)).await;
                    let _ = window.with_webview(|webview| {
                        if unsafe { mac::end_sheet(webview.ns_window(), false) } {
                            smoke::note("mac: a sheet was still open 15 s after confirming; cancelled");
                        }
                    });
                });
            } else {
                tokio::time::sleep(dwell).await;
            }
            smoke::note(format!("mac: operation to {}", target.path.display()));
            let outcome = mac::run(&webview_window, ticket, Some((target.path, target.panel, target.progress))).await;
            smoke::note(format!("mac: answered {outcome:?}"));
            return outcome;
        }
        mac::run(&webview_window, ticket, None).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview_window, ticket);
        Err("the native print command is for macOS; this platform prints with window.print()".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{still_runs, OperationState, PrintRun};
    use std::cell::RefCell;
    use std::collections::VecDeque;
    use std::ffi::c_void;
    use std::path::PathBuf;

    use objc2::rc::{Retained, Weak};
    use objc2::runtime::{AnyObject, Bool, NSObject};
    use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob, NSWindow};
    use objc2_foundation::{NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use tokio::sync::oneshot;

    pub struct Ivars {
        done: RefCell<Option<oneshot::Sender<bool>>>,
        /// The page's ticket for this print.
        ticket: String,
        /// The window the operation runs at, without keeping it alive: a
        /// closed window never matches, nor a new one at its address.
        window: Weak<NSWindow>,
        /// The operation, without keeping it alive: AppKit holds it while it
        /// runs — panel and job — and releases it when it has ended. Read on
        /// the main thread only; it holds nothing, so no cycle either.
        operation: Weak<NSPrintOperation>,
        /// The smoke holds this operation's answer back, as if AppKit never called.
        #[cfg(feature = "print-smoke")]
        hold_answer: bool,
    }

    define_class!(
        // The operation's modal delegate: AppKit calls it once, when the
        // operation has ended (job done, or the panel cancelled).
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "PlainvaPrintRunDelegate"]
        #[ivars = Ivars]
        struct RunDelegate;

        impl RunDelegate {
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn did_run(&self, _operation: &NSPrintOperation, success: Bool, _context: *mut c_void) {
                if let Some(done) = self.ivars().done.borrow_mut().take() {
                    ended(&self.ivars().ticket);
                    #[cfg(feature = "print-smoke")]
                    if self.ivars().hold_answer {
                        super::smoke::note("mac: answer held back");
                        super::smoke::hold(done);
                        return;
                    }
                    let _ = done.send(success.as_bool());
                }
            }
        }
    );

    thread_local! {
        // AppKit does not retain a modal delegate: every delegate stays here
        // until its operation has answered: dropping it earlier would leave
        // AppKit calling a freed object. Answered ones go when the next
        // operation starts — never inside their own callback. One whose
        // operation AppKit released without answering stays, and counts as
        // over (`still_runs`).
        static DELEGATES: RefCell<Vec<Retained<RunDelegate>>> = const { RefCell::new(Vec::new()) };
        // Tickets whose operation has answered, newest last: a question about
        // one of them after its delegate has gone is still answered "over".
        static ENDED: RefCell<VecDeque<String>> = const { RefCell::new(VecDeque::new()) };
    }

    const ENDED_KEPT: usize = 64;

    fn ended(ticket: &str) {
        ENDED.with(|ended| {
            let mut ended = ended.borrow_mut();
            if ended.len() == ENDED_KEPT {
                ended.pop_front();
            }
            ended.push_back(ticket.to_owned());
        });
    }

    pub async fn in_progress(window: &tauri::WebviewWindow, ticket: Option<String>) -> Result<bool, String> {
        let (tx, rx) = oneshot::channel::<Result<bool, String>>();
        window
            .with_webview(move |webview| {
                // What the smoke reads beside the answer: is a sheet at the
                // window while a job renders (the real path's progress panel)?
                #[cfg(feature = "print-smoke")]
                if !webview.ns_window().is_null() && MainThreadMarker::new().is_some() {
                    let ns_window: &NSWindow = unsafe { &*(webview.ns_window() as *const NSWindow) };
                    super::smoke::note(format!("mac: sheet at window {}", ns_window.attachedSheet().is_some()));
                }
                #[cfg(not(feature = "print-smoke"))]
                let _ = webview;
                let _ = tx.send(running(ticket.as_deref()));
            })
            .map_err(|e| e.to_string())?;
        rx.await.map_err(|_| "the window did not answer".to_string())?
    }

    fn state_of(delegate: &RunDelegate) -> OperationState {
        OperationState { answered: delegate.ivars().done.borrow().is_none(), alive: delegate.ivars().operation.load().is_some() }
    }

    /// Whether the print with `ticket` runs — true unless proven over
    /// (`still_runs`). Off the main thread nothing is proven: an error, which
    /// the page reads as running. Without a ticket: whether any operation runs.
    fn running(ticket: Option<&str>) -> Result<bool, String> {
        if MainThreadMarker::new().is_none() {
            return Err("not on the main thread".into());
        }
        let Some(ticket) = ticket else {
            return Ok(DELEGATES.with(|delegates| delegates.borrow().iter().any(|d| still_runs(Some(state_of(d)), false))));
        };
        let state = DELEGATES.with(|delegates| delegates.borrow().iter().find(|d| d.ivars().ticket == ticket).map(|d| state_of(d)));
        let answered_before = ENDED.with(|ended| ended.borrow().iter().any(|t| t == ticket));
        Ok(still_runs(state, answered_before))
    }

    /// Whether an operation that still runs is at `window`: a second one there
    /// is refused, never started beside it (AppKit would render both jobs from
    /// the same page; whether it even allows that is unknown).
    fn runs_at(window: &NSWindow) -> bool {
        DELEGATES.with(|delegates| {
            delegates.borrow().iter().any(|d| {
                d.ivars().window.load().is_some_and(|w| std::ptr::eq(&*w, window)) && still_runs(Some(state_of(d)), false)
            })
        })
    }

    /// The smoke's "person" ends the sheet at `window` — the print panel —
    /// with OK (saves) or Cancel; true when there was one.
    #[cfg(feature = "print-smoke")]
    pub unsafe fn end_sheet(window: *mut c_void, ok: bool) -> bool {
        if MainThreadMarker::new().is_none() || window.is_null() {
            return false;
        }
        let ns_window: &NSWindow = &*(window as *const NSWindow);
        match ns_window.attachedSheet() {
            Some(sheet) => {
                let code = if ok { objc2_app_kit::NSModalResponseOK } else { objc2_app_kit::NSModalResponseCancel };
                ns_window.endSheet_returnCode(&sheet, code);
                true
            }
            None => false,
        }
    }

    pub async fn run(window: &tauri::WebviewWindow, ticket: String, to_file: Option<(PathBuf, bool, bool)>) -> Result<PrintRun, String> {
        let (started_tx, started_rx) = oneshot::channel::<Result<oneshot::Receiver<bool>, String>>();
        window
            .with_webview(move |webview| {
                // with_webview runs this on the main thread, where AppKit's print UI must run.
                let started = unsafe { start(webview.inner(), webview.ns_window(), ticket, to_file) };
                let _ = started_tx.send(started);
            })
            .map_err(|e| e.to_string())?;
        let done = started_rx.await.map_err(|_| "the print operation did not start".to_string())??;
        // A dropped sender (the delegate went away without an answer) is an
        // error, never a silent "done": the page then cleans up all the same.
        let completed = done.await.map_err(|_| "the print operation ended without an answer".to_string())?;
        Ok(PrintRun { completed })
    }

    unsafe fn start(
        webview: *mut c_void,
        window: *mut c_void,
        ticket: String,
        to_file: Option<(PathBuf, bool, bool)>,
    ) -> Result<oneshot::Receiver<bool>, String> {
        let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
        if webview.is_null() || window.is_null() {
            return Err("no web view or window to print".into());
        }
        let webview: &WKWebView = &*(webview as *const WKWebView);
        let window: &NSWindow = &*(window as *const NSWindow);
        // The page starts a print only when the earlier one is proven over;
        // this holds it for every caller — a page reloaded while a job
        // renders, too.
        if runs_at(window) {
            return Err("a print still runs at this window".into());
        }

        // A copy of the shared settings, so the smoke's file target never
        // reaches the shared one. The panel starts from them, and what the
        // person chooses there holds for this print only (module comment).
        let shared = NSPrintInfo::sharedPrintInfo();
        let info: Retained<NSPrintInfo> = msg_send![&*shared, copy];
        // As the web view library did before: page margins come from the
        // page's own `@page` rule (App.css), not from the printer defaults.
        info.setTopMargin(0.0);
        info.setRightMargin(0.0);
        info.setBottomMargin(0.0);
        info.setLeftMargin(0.0);
        let to_file = to_file.map(|(path, panel, progress)| {
            info.setJobDisposition(NSPrintSaveJob);
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
            let dictionary = info.dictionary();
            let _: () = msg_send![&*dictionary, setObject: &*url, forKey: NSPrintJobSavingURL];
            (panel, progress)
        });

        let operation: Retained<NSPrintOperation> = webview.printOperationWithPrintInfo(&info);
        if let Some((panel, progress)) = to_file {
            operation.setShowsPrintPanel(panel);
            operation.setShowsProgressPanel(progress);
        }
        operation.setCanSpawnSeparateThread(true);

        #[cfg(feature = "print-smoke")]
        let options = super::smoke::take_options();

        let (done_tx, done_rx) = oneshot::channel();
        let delegate = mtm
            .alloc::<RunDelegate>()
            .set_ivars(Ivars {
                done: RefCell::new(Some(done_tx)),
                ticket,
                window: Weak::new(window),
                operation: Weak::from_retained(&operation),
                #[cfg(feature = "print-smoke")]
                hold_answer: options.hold_answer,
            });
        let delegate: Retained<RunDelegate> = msg_send![super(delegate), init];
        let delegate_object: &AnyObject = &delegate;
        operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            window,
            Some(delegate_object),
            Some(sel!(printOperationDidRun:success:contextInfo:)),
            std::ptr::null_mut(),
        );
        DELEGATES.with(|delegates| {
            let mut delegates = delegates.borrow_mut();
            delegates.retain(|waiting| waiting.ivars().done.borrow().is_some());
            delegates.push(delegate);
        });
        Ok(done_rx)
    }
}

#[cfg(test)]
mod tests {
    use super::{still_runs, OperationState};

    const fn state(answered: bool, alive: bool) -> Option<OperationState> {
        Some(OperationState { answered, alive })
    }

    #[test]
    fn a_print_runs_until_it_is_proven_over() {
        // Panel open, or the job rendering after it closed: no answer yet, alive.
        assert!(still_runs(state(false, true), false));
        // Released by AppKit without an answer: over.
        assert!(!still_runs(state(false, false), false));
        // Answered (the answer lost on the way to the page): over.
        assert!(!still_runs(state(true, true), false));
        assert!(!still_runs(state(true, false), false));
    }

    #[test]
    fn an_unknown_ticket_runs_and_one_that_answered_before_is_over() {
        assert!(still_runs(None, false));
        assert!(!still_runs(None, true));
    }
}
