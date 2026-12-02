import { invoke } from "@tauri-apps/api/core";
import { installDeviceClockSync, type DeviceClock } from "@plainva/ui";
import { getWindowBus } from "./windowBus";

/**
 * The system's 24/12-hour setting for the date/time formatter (package O2).
 * The WebView cannot see it (src-tauri/src/device_clock.rs says why); the
 * Rust side reads it at start and whenever a window gets the focus back.
 *
 * Every window holds its own formatter, so a window that reads a changed
 * setting tells the others over the window bus, and each of them reads it
 * again — the window behind, and the second vault's window, draw the new
 * clock without waiting for their own focus. Until the answer is there a
 * window shows what the WebView guesses; only display depends on it.
 */
export function initDeviceClock(): void {
  let refresh: () => void = () => {};
  installDeviceClockSync(
    () => invoke<DeviceClock>("device_clock"),
    (again) => {
      refresh = again;
      window.addEventListener("focus", again);
      void getWindowBus()
        .then((bus) => bus.onBroadcast("settings-changed", (payload) => {
          if (payload.domain === "device-clock") refresh();
        }))
        .catch(() => {
          /* no bus (browser, tests): this window alone */
        });
    },
    () => {
      void getWindowBus()
        // One clock for the machine, so the message belongs to no vault.
        .then((bus) => bus.broadcast("settings-changed", { domain: "device-clock" }, null))
        .catch(() => {
          /* no bus (browser, tests): this window alone */
        });
    },
  );
}
