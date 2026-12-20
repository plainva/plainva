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
//! A second print while one runs asks `print_in_progress` first: the earlier
//! print still runs while its panel is open at the window. When it is not,
//! the earlier operation never answered, and the page lets it go.
//!
//! The settings the person chose in the panel (printer, paper, orientation,
//! scale) become the shared ones when a print has run, so the next print
//! starts from them; the operation itself runs on a copy, so the smoke's file
//! target never reaches the shared settings.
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
    }

    #[derive(Debug, Clone, Copy, Default)]
    pub struct Options {
        /// The next operation's answer is held back, as if AppKit never called.
        pub hold_answer: bool,
        /// A scale "the person chose in the panel" for the next operation.
        pub choose_scale: Option<f64>,
    }

    static TARGET: Mutex<Option<Target>> = Mutex::new(None);
    static OPTIONS: Mutex<Options> = Mutex::new(Options { hold_answer: false, choose_scale: None });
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

    pub fn set(path: String, dwell_ms: u64, panel: bool) -> Result<(), String> {
        let mut target = TARGET.lock().map_err(|e| e.to_string())?;
        *target = Some(Target { path: PathBuf::from(path), dwell_ms, panel });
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
/// confirmed after the dwell, when `panel` is true — in a build with the
/// `print-smoke` feature. Every other build refuses, so a page can never send
/// a print anywhere but through the system's panel.
#[tauri::command]
pub fn smoke_print_to_file(path: String, dwell_ms: u64, panel: Option<bool>) -> Result<(), String> {
    #[cfg(feature = "print-smoke")]
    return smoke::set(path, dwell_ms, panel.unwrap_or(false));
    #[cfg(not(feature = "print-smoke"))]
    {
        let _ = (path, dwell_ms, panel);
        Err("printing to a file is only in the smoke build".into())
    }
}

/// For the next print only: hold its answer back, and "choose" a scale in
/// its panel — in a smoke build only.
#[tauri::command]
pub fn smoke_print_options(hold_answer: bool, choose_scale: Option<f64>) -> Result<(), String> {
    #[cfg(feature = "print-smoke")]
    return smoke::set_options(smoke::Options { hold_answer, choose_scale });
    #[cfg(not(feature = "print-smoke"))]
    {
        let _ = (hold_answer, choose_scale);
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

/// Whether a print of this window still runs: on macOS, an operation that
/// has not answered while its print panel is open at the window. Asked by
/// the page before a second print (src/services/printView.ts); false means
/// an earlier print that never answered may be let go. Other platforms print
/// with `window.print()`, which blocks the page: false.
#[tauri::command]
pub async fn print_in_progress(webview_window: tauri::WebviewWindow) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let open = mac::in_progress(&webview_window).await;
        #[cfg(feature = "print-smoke")]
        smoke::note(format!("mac: in progress {open:?}"));
        open
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = webview_window;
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
pub async fn print_webview(webview_window: tauri::WebviewWindow) -> Result<PrintRun, String> {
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
            let outcome = mac::run(&webview_window, Some((target.path, target.panel))).await;
            smoke::note(format!("mac: answered {outcome:?}"));
            return outcome;
        }
        mac::run(&webview_window, None).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = webview_window;
        Err("the native print command is for macOS; this platform prints with window.print()".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::PrintRun;
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::path::PathBuf;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool, NSObject};
    use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob, NSPrintSpoolJob, NSWindow};
    use objc2_foundation::{NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use tokio::sync::oneshot;

    pub struct Ivars {
        done: RefCell<Option<oneshot::Sender<bool>>>,
        /// The window the operation runs at (its address, only compared).
        window: usize,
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
            fn did_run(&self, operation: &NSPrintOperation, success: Bool, _context: *mut c_void) {
                if success.as_bool() {
                    share_settings(operation);
                }
                if let Some(done) = self.ivars().done.borrow_mut().take() {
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

    /// The panel's choices become the shared settings, for the next print —
    /// as a print job to the printer, never to the file the operation saved to.
    fn share_settings(operation: &NSPrintOperation) {
        let used = operation.printInfo();
        unsafe {
            let next: Retained<NSPrintInfo> = msg_send![&*used, copy];
            next.setJobDisposition(NSPrintSpoolJob);
            let dictionary = next.dictionary();
            let _: () = msg_send![&*dictionary, removeObjectForKey: NSPrintJobSavingURL];
            NSPrintInfo::setSharedPrintInfo(&next);
            #[cfg(feature = "print-smoke")]
            super::smoke::note(format!(
                "mac: shares scale {} (shared now {})",
                used.scalingFactor(),
                NSPrintInfo::sharedPrintInfo().scalingFactor()
            ));
        }
    }

    thread_local! {
        // AppKit does not retain a modal delegate: every delegate stays here
        // until its operation has answered. A page reloaded while the panel
        // is open can start a second operation before the first has ended;
        // dropping the first delegate then would leave AppKit calling a freed
        // object. Answered ones go when the next operation starts — never
        // inside their own callback.
        static DELEGATES: RefCell<Vec<Retained<RunDelegate>>> = const { RefCell::new(Vec::new()) };
    }

    pub async fn in_progress(window: &tauri::WebviewWindow) -> Result<bool, String> {
        let (tx, rx) = oneshot::channel::<bool>();
        window
            .with_webview(move |webview| {
                let open = unsafe { panel_open(webview.ns_window()) };
                let _ = tx.send(open);
            })
            .map_err(|e| e.to_string())?;
        rx.await.map_err(|_| "the window did not answer".to_string())
    }

    /// An operation at `window` that has not answered, with a panel (sheet) open there.
    unsafe fn panel_open(window: *mut c_void) -> bool {
        if MainThreadMarker::new().is_none() || window.is_null() {
            return false;
        }
        let waiting = DELEGATES.with(|delegates| {
            delegates
                .borrow()
                .iter()
                .any(|d| d.ivars().window == window as usize && d.ivars().done.borrow().is_some())
        });
        let ns_window: &NSWindow = &*(window as *const NSWindow);
        waiting && ns_window.attachedSheet().is_some()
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

    pub async fn run(window: &tauri::WebviewWindow, to_file: Option<(PathBuf, bool)>) -> Result<PrintRun, String> {
        let (started_tx, started_rx) = oneshot::channel::<Result<oneshot::Receiver<bool>, String>>();
        window
            .with_webview(move |webview| {
                // with_webview runs this on the main thread, where AppKit's print UI must run.
                let started = unsafe { start(webview.inner(), webview.ns_window(), to_file) };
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
        to_file: Option<(PathBuf, bool)>,
    ) -> Result<oneshot::Receiver<bool>, String> {
        let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
        if webview.is_null() || window.is_null() {
            return Err("no web view or window to print".into());
        }
        let webview: &WKWebView = &*(webview as *const WKWebView);
        let window: &NSWindow = &*(window as *const NSWindow);

        // A copy of the shared settings, so the smoke's file target never
        // reaches the shared one. The panel starts from them; what the person
        // chooses there goes into the operation's settings, which become the
        // shared ones when the print has run (`share_settings`).
        let shared = NSPrintInfo::sharedPrintInfo();
        let info: Retained<NSPrintInfo> = msg_send![&*shared, copy];
        #[cfg(feature = "print-smoke")]
        super::smoke::note(format!("mac: shared scale {}, copy {}", shared.scalingFactor(), info.scalingFactor()));
        // As the web view library did before: page margins come from the
        // page's own `@page` rule (App.css), not from the printer defaults.
        info.setTopMargin(0.0);
        info.setRightMargin(0.0);
        info.setBottomMargin(0.0);
        info.setLeftMargin(0.0);
        let to_file = to_file.map(|(path, panel)| {
            info.setJobDisposition(NSPrintSaveJob);
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
            let dictionary = info.dictionary();
            let _: () = msg_send![&*dictionary, setObject: &*url, forKey: NSPrintJobSavingURL];
            panel
        });

        let operation: Retained<NSPrintOperation> = webview.printOperationWithPrintInfo(&info);
        if let Some(panel) = to_file {
            operation.setShowsPrintPanel(panel);
            operation.setShowsProgressPanel(false);
        }
        operation.setCanSpawnSeparateThread(true);

        #[cfg(feature = "print-smoke")]
        let options = super::smoke::take_options();
        #[cfg(feature = "print-smoke")]
        {
            let used = operation.printInfo();
            super::smoke::note(format!("mac: starts with scale {}", used.scalingFactor()));
            if let Some(scale) = options.choose_scale {
                // As if the person chose it in the panel.
                used.setScalingFactor(scale);
            }
        }

        let (done_tx, done_rx) = oneshot::channel();
        let delegate = mtm
            .alloc::<RunDelegate>()
            .set_ivars(Ivars {
                done: RefCell::new(Some(done_tx)),
                window: window as *const NSWindow as usize,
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
