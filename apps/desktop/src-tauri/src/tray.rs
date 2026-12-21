//! Running in the background: the tray icon and the window's close behaviour.
//!
//! Reminders on the desktop only fire while Plainva is running (S11b). This is
//! what lets a person keep it running without keeping a window in the way — and
//! it is the one feature that can strand someone: hide the window with nothing
//! to bring it back, and the app is a process they can only end in a task
//! manager.
//!
//! The plan proposed gating the switch on `TrayIconBuilder::build()` succeeding.
//! Measuring says that is not enough on Linux: `tray-icon` 0.24 builds on
//! `libappindicator`, which registers the item over D-Bus whether or not any
//! host is listening. The build succeeds; nothing appears. So the gate here is
//! not a prediction — the caller turns the icon on, ASKS whether it can be seen,
//! and only then keeps the setting. Proof by observation, on every platform.
//!
//! The safety property that follows: `prevent_close` applies only while a tray
//! icon is actually registered. No icon, no captured close — ever.

use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{TrayIcon, TrayIconBuilder},
    AppHandle, Emitter, Manager, Runtime,
};

#[derive(Default)]
pub struct TrayState {
    icon: Mutex<Option<TrayIcon>>,
    /// The "next appointment" entry, kept so its text can be refreshed without
    /// rebuilding the whole menu.
    next_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

/// Brings the main window back and focuses it.
fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(win) = crate::window_retire::live_window(app, MAIN_WINDOW) {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

/// Whether a tray icon is registered right now. The window's close handler asks
/// this, so the answer is the single source of truth for "may closing hide?".
pub fn tray_active<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<TrayState>()
        .icon
        .lock()
        .map(|i| i.is_some())
        .unwrap_or(false)
}

/// Builds the tray icon with a localized menu. Labels come from the caller so
/// they follow the app's language rather than a second, untranslated copy here.
#[tauri::command]
pub fn tray_enable(
    app: AppHandle,
    open_label: String,
    new_task_label: String,
    journal_label: String,
    next_label: String,
    quit_label: String,
) -> Result<(), String> {
    let state = app.state::<TrayState>();
    {
        let guard = state.icon.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Ok(()); // already up — enabling twice is a no-op, not an error
        }
    }

    let open = MenuItem::with_id(&app, "open", &open_label, true, None::<&str>).map_err(|e| e.to_string())?;
    // Capturing a task is the one thing worth doing from a hidden window: it
    // brings the window up on the tasks view with the capture field focused.
    let new_task = MenuItem::with_id(&app, "new-task", &new_task_label, true, None::<&str>).map_err(|e| e.to_string())?;
    // The journal entry is the other thing worth doing from a hidden window:
    // one line into today's daily note, no note to open first.
    let journal = MenuItem::with_id(&app, "journal", &journal_label, true, None::<&str>).map_err(|e| e.to_string())?;
    // Disabled on purpose: it reports, it does not act. Clicking the appointment
    // itself belongs in the calendar, which "open" leads to.
    let next = MenuItem::with_id(&app, "next", &next_label, false, None::<&str>).map_err(|e| e.to_string())?;
    let sep = PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?;
    let quit = MenuItem::with_id(&app, "quit", &quit_label, true, None::<&str>).map_err(|e| e.to_string())?;
    let menu = Menu::with_items(&app, &[&open, &new_task, &journal, &next, &sep, &quit]).map_err(|e| e.to_string())?;

    let icon = TrayIconBuilder::new()
        .icon(app.default_window_icon().cloned().ok_or("no app icon")?)
        .tooltip("Plainva")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "new-task" => {
                show_main(app);
                // The window decides what "new task" means; the tray only asks.
                let _ = app.emit("plainva-tray-new-task", ());
            }
            "journal" => {
                show_main(app);
                let _ = app.emit("plainva-tray-journal", ());
            }
            // Ending the app from the tray must really end it — a "quit" that
            // only hides is the trap this whole file exists to avoid.
            "quit" => app.exit(0),
            _ => {}
        })
        .build(&app)
        .map_err(|e| e.to_string())?;

    *state.icon.lock().map_err(|e| e.to_string())? = Some(icon);
    *state.next_item.lock().map_err(|e| e.to_string())? = Some(next);
    Ok(())
}

/// Removes the tray icon. Closing the window quits again from this moment on.
#[tauri::command]
pub fn tray_disable(app: AppHandle) -> Result<(), String> {
    let state = app.state::<TrayState>();
    *state.next_item.lock().map_err(|e| e.to_string())? = None;
    let icon = state.icon.lock().map_err(|e| e.to_string())?.take();
    drop(icon); // dropping the handle removes the icon
    Ok(())
}

/// Updates the "next appointment" line in the tray menu.
#[tauri::command]
pub fn tray_set_next(app: AppHandle, text: String) -> Result<(), String> {
    if let Some(item) = app.state::<TrayState>().next_item.lock().map_err(|e| e.to_string())?.as_ref() {
        item.set_text(text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The one window whose close may hide: the central one. Running in the
/// background is what keeps reminders firing; the central window is the app.
pub const MAIN_WINDOW: &str = "main";

/// Whether a close of the window with this label may hide it instead of
/// closing it.
///
/// Only the central window, and only while a tray icon is registered. Every
/// other window — the quick capture, an auxiliary or full second window, a
/// mail draft — closes for real: hidden, it kept its page, its memory and its
/// timers, and whoever opened it again found an invisible window and only
/// focused it (issue #210: the global quick capture opened once per start).
pub fn may_hide_on_close(label: &str, tray_active: bool) -> bool {
    tray_active && label == MAIN_WINDOW
}

/// Hides the central window instead of quitting, but ONLY while a tray icon is
/// registered (`may_hide_on_close`). Returns true when the close was captured.
pub fn hide_instead_of_quit<R: Runtime>(window: &tauri::Window<R>) -> bool {
    let app = window.app_handle();
    if !may_hide_on_close(window.label(), tray_active(app)) {
        return false;
    }
    let _ = window.hide();
    let _ = app.emit("plainva-hidden-to-tray", ());
    true
}

#[cfg(test)]
mod tests {
    //! The close handler asks `tray_active`, and `tray_active` reads the icon —
    //! not a setting, not a remembered flag. That indirection IS the safety
    //! property: a setting can say "run in the background" while no icon exists
    //! (the environment changed between sessions), and in that state closing
    //! must still quit.
    //!
    //! A `TrayIcon` cannot be constructed without a running app, so what is
    //! pinned here is the state machine around it: empty means inactive, and
    //! disabling empties it.

    use super::{may_hide_on_close, TrayState, MAIN_WINDOW};

    #[test]
    fn only_the_central_window_hides_on_close() {
        assert!(may_hide_on_close(MAIN_WINDOW, true), "the central window runs on in the tray");
        // Every other window the app opens closes for real (issue #210).
        for label in ["capture-main", "aux-1", "full-2", "compose-3", "mainx", "Main", ""] {
            assert!(!may_hide_on_close(label, true), "{label:?} must close, not hide");
        }
    }

    #[test]
    fn without_a_tray_icon_nothing_hides() {
        for label in [MAIN_WINDOW, "capture-main", "aux-1"] {
            assert!(!may_hide_on_close(label, false), "{label:?} must close without an icon");
        }
    }

    #[test]
    fn a_fresh_state_is_inactive() {
        let state = TrayState::default();
        assert!(state.icon.lock().unwrap().is_none(), "no icon before one is built");
    }

    #[test]
    fn taking_the_icon_out_leaves_the_state_inactive() {
        let state = TrayState::default();
        // Stands in for `tray_disable`, which take()s the icon and drops it.
        let taken = state.icon.lock().unwrap().take();
        assert!(taken.is_none());
        assert!(state.icon.lock().unwrap().is_none(), "disabling must leave nothing behind");
    }
}
