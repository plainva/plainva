//! macOS EventKit bridge commands for calendars and reminders.
//!
//! On macOS this calls the Objective-C shim (`src/macos_eventkit.m`) compiled
//! by `build.rs`. On Windows and Linux every command returns `"unsupported"` so
//! the rest of the desktop build stays untouched.

use serde_json::Value;

#[cfg(target_os = "macos")]
mod ffi {
    use std::ffi::{CStr, CString};
    use std::os::raw::{c_char, c_double, c_int};

    extern "C" {
        pub fn device_pim_free_string(ptr: *mut c_char);
        pub fn device_pim_authorization_status() -> *mut c_char;
        pub fn device_pim_request_access(want_events: c_int, want_reminders: c_int) -> *mut c_char;
        pub fn device_pim_open_settings() -> *mut c_char;
        pub fn device_pim_list_collections() -> *mut c_char;
        pub fn device_pim_events(calendar_id: *const c_char, from_ts: c_double, to_ts: c_double) -> *mut c_char;
        pub fn device_pim_event(event_id: *const c_char, has_occ_start: c_int, occ_start_ts: c_double) -> *mut c_char;
        pub fn device_pim_create_event(calendar_id: *const c_char, draft_json: *const c_char) -> *mut c_char;
        pub fn device_pim_update_event(event_id: *const c_char, has_occ_start: c_int, occ_start_ts: c_double, draft_json: *const c_char) -> *mut c_char;
        pub fn device_pim_delete_event(event_id: *const c_char, has_occ_start: c_int, occ_start_ts: c_double) -> *mut c_char;
        pub fn device_pim_reminders(list_id: *const c_char) -> *mut c_char;
        pub fn device_pim_reminder(reminder_id: *const c_char) -> *mut c_char;
        pub fn device_pim_create_reminder(list_id: *const c_char, draft_json: *const c_char) -> *mut c_char;
        pub fn device_pim_update_reminder(reminder_id: *const c_char, draft_json: *const c_char) -> *mut c_char;
        pub fn device_pim_delete_reminder(reminder_id: *const c_char) -> *mut c_char;
    }

    pub fn take_json(ptr: *mut c_char) -> Result<serde_json::Value, String> {
        if ptr.is_null() {
            return Err("EventKit returned null".into());
        }
        let s = unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() };
        unsafe { device_pim_free_string(ptr) };
        let val: serde_json::Value = serde_json::from_str(&s).map_err(|e| e.to_string())?;
        if let Some(err) = val.get("error").and_then(|e| e.as_str()) {
            return Err(err.to_string());
        }
        Ok(val)
    }

    pub fn cstr(s: &str) -> Result<CString, String> {
        CString::new(s).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn device_pim_supported() -> bool {
    cfg!(target_os = "macos")
}

#[tauri::command]
pub async fn device_pim_authorization_status() -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(|| ffi::take_json(unsafe { ffi::device_pim_authorization_status() }))
            .await
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(serde_json::json!({ "events": "unsupported", "reminders": "unsupported" }))
    }
}

#[tauri::command]
pub async fn device_pim_request_access(events: bool, reminders: bool) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            ffi::take_json(unsafe { ffi::device_pim_request_access(events as i32, reminders as i32) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (events, reminders);
        Ok(serde_json::json!({ "events": "unsupported", "reminders": "unsupported" }))
    }
}

#[tauri::command]
pub async fn device_pim_open_settings() -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return ffi::take_json(unsafe { ffi::device_pim_open_settings() });
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(serde_json::json!({ "ok": false }))
    }
}

#[tauri::command]
pub async fn device_pim_list_collections() -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(|| ffi::take_json(unsafe { ffi::device_pim_list_collections() }))
            .await
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(serde_json::json!({ "collections": [] }))
    }
}

#[tauri::command]
pub async fn device_pim_events(calendar_id: String, from_ts: f64, to_ts: f64) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let cid = ffi::cstr(&calendar_id)?;
            ffi::take_json(unsafe { ffi::device_pim_events(cid.as_ptr(), from_ts, to_ts) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (calendar_id, from_ts, to_ts);
        Ok(serde_json::json!({ "events": [] }))
    }
}

#[tauri::command]
pub async fn device_pim_event(id: String, occurrence_start_ts: Option<f64>) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let eid = ffi::cstr(&id)?;
            let (has, occ) = match occurrence_start_ts {
                Some(t) => (1, t),
                None => (0, 0.0),
            };
            ffi::take_json(unsafe { ffi::device_pim_event(eid.as_ptr(), has, occ) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, occurrence_start_ts);
        Ok(serde_json::json!({ "event": null }))
    }
}

#[tauri::command]
pub async fn device_pim_create_event(calendar_id: String, draft: Value) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let cid = ffi::cstr(&calendar_id)?;
            let dj = ffi::cstr(&draft.to_string())?;
            ffi::take_json(unsafe { ffi::device_pim_create_event(cid.as_ptr(), dj.as_ptr()) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (calendar_id, draft);
        Err("unsupported".into())
    }
}

#[tauri::command]
pub async fn device_pim_update_event(id: String, occurrence_start_ts: Option<f64>, draft: Value) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let eid = ffi::cstr(&id)?;
            let dj = ffi::cstr(&draft.to_string())?;
            let (has, occ) = match occurrence_start_ts {
                Some(t) => (1, t),
                None => (0, 0.0),
            };
            ffi::take_json(unsafe { ffi::device_pim_update_event(eid.as_ptr(), has, occ, dj.as_ptr()) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, occurrence_start_ts, draft);
        Err("unsupported".into())
    }
}

#[tauri::command]
pub async fn device_pim_delete_event(id: String, occurrence_start_ts: Option<f64>) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let eid = ffi::cstr(&id)?;
            let (has, occ) = match occurrence_start_ts {
                Some(t) => (1, t),
                None => (0, 0.0),
            };
            ffi::take_json(unsafe { ffi::device_pim_delete_event(eid.as_ptr(), has, occ) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, occurrence_start_ts);
        Err("unsupported".into())
    }
}

#[tauri::command]
pub async fn device_pim_reminders(list_id: String) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let lid = ffi::cstr(&list_id)?;
            ffi::take_json(unsafe { ffi::device_pim_reminders(lid.as_ptr()) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = list_id;
        Ok(serde_json::json!({ "reminders": [] }))
    }
}

#[tauri::command]
pub async fn device_pim_reminder(id: String) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let rid = ffi::cstr(&id)?;
            ffi::take_json(unsafe { ffi::device_pim_reminder(rid.as_ptr()) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = id;
        Ok(serde_json::json!({ "reminder": null }))
    }
}

#[tauri::command]
pub async fn device_pim_create_reminder(list_id: String, draft: Value) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let lid = ffi::cstr(&list_id)?;
            let dj = ffi::cstr(&draft.to_string())?;
            ffi::take_json(unsafe { ffi::device_pim_create_reminder(lid.as_ptr(), dj.as_ptr()) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (list_id, draft);
        Err("unsupported".into())
    }
}

#[tauri::command]
pub async fn device_pim_update_reminder(id: String, draft: Value) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let rid = ffi::cstr(&id)?;
            let dj = ffi::cstr(&draft.to_string())?;
            ffi::take_json(unsafe { ffi::device_pim_update_reminder(rid.as_ptr(), dj.as_ptr()) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, draft);
        Err("unsupported".into())
    }
}

#[tauri::command]
pub async fn device_pim_delete_reminder(id: String) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return tokio::task::spawn_blocking(move || {
            let rid = ffi::cstr(&id)?;
            ffi::take_json(unsafe { ffi::device_pim_delete_reminder(rid.as_ptr()) })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = id;
        Err("unsupported".into())
    }
}
