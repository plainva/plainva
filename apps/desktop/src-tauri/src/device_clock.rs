//! The operating system's clock setting: 24 or 12 hours (interface plan O2).
//!
//! The web view does not see it: `Intl` there derives the hour cycle from a
//! language region (WebView2 and Android's WebView from the browser language,
//! WebKitGTK from the process's language), not from the system's switch or
//! from `LC_TIME`. What each platform's WebView does was not tried on a device
//! except WebKitGTK; the reader below asks the system itself either way. The page asks here once at start and whenever the
//! window comes back to the front, and formats every time of day with the
//! answer (`packages/ui/src/lib/dateTimeFormat.ts`). Read-only, no state.
//!
//! The answer is either the hour cycle itself, where the system has a setting
//! of its own (Windows' short time; macOS' hour pattern, which carries its
//! 24-hour switch), or the region the system formats times in (`LC_TIME` on
//! Linux), which the page turns into an hour cycle through `Intl`. Neither: the
//! page keeps its own guess.

use serde::Serialize;

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceClock {
    /// "h23" or "h12" — the system's own switch or pattern.
    pub hour_cycle: Option<&'static str>,
    /// The region times are formatted in (e.g. "en_GB.UTF-8"), where there is no switch.
    pub region: Option<String>,
}

/// Reads a time pattern ("HH:mm", "h:mm tt", "H.mm", "a K:mm"), skipping quoted
/// literals: `H` and `k` count 24 hours, `h` and `K` 12. The hour decides, not a
/// day period, which may be "a", "tt" or "B".
#[cfg_attr(not(any(target_os = "windows", target_os = "macos")), allow(dead_code))]
pub fn cycle_of_pattern(pattern: &str) -> Option<&'static str> {
    let mut quoted = false;
    for c in pattern.chars() {
        match c {
            '\'' => quoted = !quoted,
            'H' | 'k' if !quoted => return Some("h23"),
            'h' | 'K' if !quoted => return Some("h12"),
            _ => {}
        }
    }
    None
}

/// The POSIX locale that formats times: `LC_ALL`, then `LC_TIME`, then `LANG`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn time_locale_of(get: impl Fn(&str) -> Option<String>) -> Option<String> {
    ["LC_ALL", "LC_TIME", "LANG"]
        .iter()
        .filter_map(|name| get(name))
        .map(|value| value.trim().to_string())
        .find(|value| !value.is_empty())
}

#[cfg(target_os = "windows")]
fn read() -> DeviceClock {
    use windows_sys::Win32::Globalization::GetLocaleInfoEx;
    // LOCALE_SSHORTTIME: the short time the taskbar shows, as the person set it in the region settings.
    const LOCALE_SSHORTTIME: u32 = 0x79;
    let mut buffer = [0u16; 80];
    // SAFETY: a null locale name is LOCALE_NAME_USER_DEFAULT; the buffer and its length in UTF-16 units belong together.
    let written = unsafe { GetLocaleInfoEx(std::ptr::null(), LOCALE_SSHORTTIME, buffer.as_mut_ptr(), buffer.len() as i32) };
    if written <= 1 {
        return DeviceClock::default();
    }
    let pattern = String::from_utf16_lossy(&buffer[..(written as usize - 1)]);
    DeviceClock { hour_cycle: cycle_of_pattern(&pattern), region: None }
}

/// macOS asks the system as the iPhone does (`DeviceClockPlugin.swift`): the
/// hour skeleton "j" for the person's current locale, which carries the
/// "24-hour time" switch and a region set apart from the language
/// (`en_US@rg=dezzzz`). No preference keys of its own are read. Never run on a
/// Mac (interface plan O2): compiled in CI only.
#[cfg(target_os = "macos")]
fn read() -> DeviceClock {
    use objc2_foundation::{ns_string, NSDateFormatter, NSLocale};
    // The locale that follows the system settings while the app runs.
    let locale = NSLocale::autoupdatingCurrentLocale();
    // SAFETY: a class method with a constant template, no options and a live locale.
    #[allow(unused_unsafe)]
    let pattern = unsafe { NSDateFormatter::dateFormatFromTemplate_options_locale(ns_string!("j"), 0, Some(&locale)) };
    DeviceClock { hour_cycle: pattern.and_then(|p| cycle_of_pattern(&p.to_string())), region: None }
}

/// Linux has no system-wide 12/24-hour switch: the hour cycle is the time
/// locale's (`LC_TIME`). The switches GNOME, KDE and COSMIC keep for their own
/// panel clocks are not read — a named limit (interface plan O2): a person who
/// flips one of them, and not the region, keeps the region's clock in Plainva.
/// A changed locale reaches a process only at its next start.
#[cfg(target_os = "linux")]
fn read() -> DeviceClock {
    DeviceClock { hour_cycle: None, region: time_locale_of(|name| std::env::var(name).ok()) }
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn read() -> DeviceClock {
    DeviceClock::default()
}

#[tauri::command]
pub fn device_clock() -> DeviceClock {
    read()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_hour_cycle_of_a_pattern() {
        assert_eq!(cycle_of_pattern("HH:mm"), Some("h23"));
        assert_eq!(cycle_of_pattern("H.mm"), Some("h23"));
        assert_eq!(cycle_of_pattern("h:mm tt"), Some("h12"));
        assert_eq!(cycle_of_pattern("tt hh:mm"), Some("h12"));
        // A quoted literal is no field: "'h'" in a pattern is the letter, not the hour.
        assert_eq!(cycle_of_pattern("'h' HH:mm"), Some("h23"));
        assert_eq!(cycle_of_pattern("mm:ss"), None);
        // ICU's other two hour fields, and a flexible day period (Taiwan "Bh").
        assert_eq!(cycle_of_pattern("a K:mm"), Some("h12"));
        assert_eq!(cycle_of_pattern("kk:mm"), Some("h23"));
        assert_eq!(cycle_of_pattern("Bh"), Some("h12"));
    }

    #[test]
    fn the_time_locale_follows_posix_precedence() {
        fn env(all: Option<&'static str>, time: Option<&'static str>, lang: Option<&'static str>) -> impl Fn(&str) -> Option<String> {
            move |name: &str| match name {
                "LC_ALL" => all.map(String::from),
                "LC_TIME" => time.map(String::from),
                "LANG" => lang.map(String::from),
                _ => None,
            }
        }
        assert_eq!(time_locale_of(env(None, Some("en_GB.UTF-8"), Some("en_US.UTF-8"))), Some("en_GB.UTF-8".into()));
        assert_eq!(time_locale_of(env(Some("de_DE.UTF-8"), Some("en_US.UTF-8"), None)), Some("de_DE.UTF-8".into()));
        assert_eq!(time_locale_of(env(Some(""), None, Some("en_US.UTF-8"))), Some("en_US.UTF-8".into()));
        assert_eq!(time_locale_of(env(None, None, None)), None);
    }
}
