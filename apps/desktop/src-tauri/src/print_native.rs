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
//! The smoke (`wdio/print.e2e.ts`, cargo feature `print-smoke`) cannot drive
//! the print panel. It names a PDF file instead (`smoke_print_to_file`); the
//! same operation then runs without panels and saves there, after a pause
//! that stands for the time a person spends in the panel. Without that
//! feature nothing in a build can print anywhere but through the system's
//! own panel.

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
    //! Print to a file without a panel — the native smoke only.
    use std::path::PathBuf;
    use std::sync::Mutex;

    #[derive(Debug, Clone)]
    pub struct Target {
        pub path: PathBuf,
        /// How long "the person" stays in the panel before the job runs.
        #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
        pub dwell_ms: u64,
    }

    static TARGET: Mutex<Option<Target>> = Mutex::new(None);

    pub fn target() -> Option<Target> {
        TARGET.lock().ok().and_then(|t| t.clone())
    }

    pub fn set(path: String, dwell_ms: u64) -> Result<(), String> {
        let mut target = TARGET.lock().map_err(|e| e.to_string())?;
        *target = Some(Target { path: PathBuf::from(path), dwell_ms });
        Ok(())
    }
}

/// The next prints go to `path`, after `dwell_ms` — in a build with the
/// `print-smoke` feature. Every other build refuses, so a page can never send
/// a print anywhere but through the system's panel.
#[tauri::command]
pub fn smoke_print_to_file(path: String, dwell_ms: u64) -> Result<(), String> {
    #[cfg(feature = "print-smoke")]
    return smoke::set(path, dwell_ms);
    #[cfg(not(feature = "print-smoke"))]
    {
        let _ = (path, dwell_ms);
        Err("printing to a file is only in the smoke build".into())
    }
}

/// DIAGNOSTIC STAGE (before the fix): the command keeps the shape it had —
/// it starts the operation and returns at once, while the panel is still
/// open. In a smoke build with a file target the same happens with the
/// panel-less operation, started after the dwell.
#[tauri::command]
pub async fn print_webview(webview_window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(all(target_os = "macos", feature = "print-smoke"))]
    if let Some(target) = smoke::target() {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(target.dwell_ms)).await;
            let outcome = mac::run(&webview_window, Some(target.path)).await;
            eprintln!("[print-smoke] operation ended: {outcome:?}");
        });
        return Ok(());
    }
    webview_window.print().map_err(|e| e.to_string())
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
    use objc2_app_kit::{NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob, NSWindow};
    use objc2_foundation::{NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use tokio::sync::oneshot;

    pub struct Ivars {
        done: RefCell<Option<oneshot::Sender<bool>>>,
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
                    let _ = done.send(success.as_bool());
                }
            }
        }
    );

    thread_local! {
        // The delegate of the last operation: AppKit does not retain a modal
        // delegate. It is replaced by the next one, never dropped inside its
        // own callback.
        static CURRENT: RefCell<Option<Retained<RunDelegate>>> = const { RefCell::new(None) };
    }

    pub async fn run(window: &tauri::WebviewWindow, to_file: Option<PathBuf>) -> Result<PrintRun, String> {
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
        to_file: Option<PathBuf>,
    ) -> Result<oneshot::Receiver<bool>, String> {
        let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
        if webview.is_null() || window.is_null() {
            return Err("no web view or window to print".into());
        }
        let webview: &WKWebView = &*(webview as *const WKWebView);
        let window: &NSWindow = &*(window as *const NSWindow);

        // A copy of the shared settings: the panel starts from what the person
        // chose last, and the smoke's file target never reaches the shared one.
        let shared = NSPrintInfo::sharedPrintInfo();
        let info: Retained<NSPrintInfo> = msg_send![&*shared, copy];
        // As the web view library did before: page margins come from the
        // page's own `@page` rule (App.css), not from the printer defaults.
        info.setTopMargin(0.0);
        info.setRightMargin(0.0);
        info.setBottomMargin(0.0);
        info.setLeftMargin(0.0);
        let to_file = to_file.is_some_and(|path| {
            info.setJobDisposition(NSPrintSaveJob);
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
            let dictionary = info.dictionary();
            let _: () = msg_send![&*dictionary, setObject: &*url, forKey: NSPrintJobSavingURL];
            true
        });

        let operation: Retained<NSPrintOperation> = webview.printOperationWithPrintInfo(&info);
        if to_file {
            operation.setShowsPrintPanel(false);
            operation.setShowsProgressPanel(false);
        }
        operation.setCanSpawnSeparateThread(true);

        let (done_tx, done_rx) = oneshot::channel();
        let delegate = mtm.alloc::<RunDelegate>().set_ivars(Ivars { done: RefCell::new(Some(done_tx)) });
        let delegate: Retained<RunDelegate> = msg_send![super(delegate), init];
        let delegate_object: &AnyObject = &delegate;
        operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            window,
            Some(delegate_object),
            Some(sel!(printOperationDidRun:success:contextInfo:)),
            std::ptr::null_mut(),
        );
        CURRENT.with(|current| *current.borrow_mut() = Some(delegate));
        Ok(done_rx)
    }
}

#[cfg(all(target_os = "linux", feature = "print-smoke"))]
pub mod linux_smoke {
    //! WebKitGTK prints the page's `window.print()` through its "print"
    //! signal. With a smoke target set, the operation prints to that file
    //! without the dialog — in the same (synchronous) print mode WebKit gave
    //! the operation for a DOM print, so `window.print()` returns when the
    //! job has run, as it does after the dialog.
    use webkit2gtk::{PrintOperationExt, WebViewExt};

    pub fn install(window: &tauri::WebviewWindow) {
        let _ = window.with_webview(|webview| {
            webview.inner().connect_print(|_view, operation| {
                let Some(target) = super::smoke::target() else { return false };
                let settings = gtk::PrintSettings::new();
                settings.set_printer("Print to File");
                settings.set(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT.as_str(), Some("pdf"));
                let uri = format!("file://{}", target.path.to_string_lossy());
                settings.set(gtk::PRINT_SETTINGS_OUTPUT_URI.as_str(), Some(&uri));
                operation.set_print_settings(&settings);
                operation.print();
                true
            });
        });
    }
}
